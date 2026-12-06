"""Prepara a rede de caminhada e os indicadores do município do Rio de Janeiro."""
import argparse
import csv
import gzip
import io
import json
import math
import tempfile
from collections import defaultdict
from functools import lru_cache
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import osmium
import shapely
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Point, shape
from shapely.ops import unary_union

from agregar_microdados import agregar
from preparar_dados import (
    DESPROJETAR, LOCAIS, PE_EXPLICITO, PERIODO, PROJETAR, RUAS_A_PE, RUAS_PRINCIPAIS,
    feicao, ler_cisps, ler_indicadores, permite_acesso,
)
from preparar_grade import extrair_shapefile, ler_grade

PONTOS = LOCAIS + (
    ("Central do Brasil", -22.90305, -43.19172),
    ("Maracanã", -22.91108, -43.23019),
    ("Parque Madureira", -22.86755, -43.34388),
    ("Terminal Alvorada", -22.99812, -43.36698),
    ("Pontal do Recreio", -23.03670, -43.47754),
    ("Estação Campo Grande", -22.90299, -43.55692),
    ("Estação Santa Cruz", -22.91540, -43.68619),
    ("Praia de Sepetiba", -22.97181, -43.71264),
    ("Quinta da Boa Vista", -22.90625, -43.22463),
    ("Ilha de Paquetá · Barca", -22.76070, -43.10518),
    ("Praia da Brisa", -22.99723, -43.62885),
    ("Praia de Copacabana", -22.97089, -43.18276),
    ("Praça Nossa Senhora da Paz", -22.98386, -43.20398),
    ("Aeroporto Santos Dumont", -22.91206, -43.16449),
)

def arquivo_json(caminho):
    return json.loads(caminho.read_text(encoding="utf-8"))

def salvar(destino, nome, dados):
    bruto = (json.dumps(dados, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
    (destino / nome).write_bytes(gzip.compress(bruto, compresslevel=6, mtime=0))

def selecionar_cisps(ocorrencias):
    with ocorrencias.open(encoding="latin-1", newline="") as csv_isp:
        ids = {int(r["cisp"]) for r in csv.DictReader(csv_isp, delimiter=";")
               if r["ano"] == str(PERIODO) and r["regiao"] == "Capital"}
    return {codigo: f"CISP {codigo}" for codigo in sorted(ids)}

def extrair_rede(pbf, municipio):
    shapely.prepare(municipio)
    oeste, sul, leste, norte = municipio.bounds
    nos, ligacoes = {}, {}
    nomes = defaultdict(list)
    fundo = []
    bloqueios = set()

    @lru_cache(maxsize=300_000)
    def dentro(x, y):
        return shapely.intersects_xy(municipio, x, y)

    leitor = osmium.FileProcessor(pbf).with_locations()
    for elemento in leitor:
        if elemento.is_node():
            loc = elemento.location
            if (elemento.tags.get("barrier") and oeste <= loc.lon <= leste and sul <= loc.lat <= norte
                    and not permite_acesso(elemento.tags)):
                bloqueios.add(elemento.id)
            continue
        if not elemento.is_way():
            continue
        tags = elemento.tags
        tipo = tags.get("highway")
        if tipo not in RUAS_A_PE | RUAS_PRINCIPAIS:
            continue
        caminhavel = tipo in RUAS_A_PE and permite_acesso(tags) and tags.get("area") != "yes"
        if tipo == "cycleway" and tags.get("foot") not in PE_EXPLICITO:
            caminhavel = False
        if not caminhavel and tipo not in RUAS_PRINCIPAIS:
            continue

        pontos = [(n.ref, n.lon, n.lat) for n in elemento.nodes if n.location.valid()]
        # O extrato regional inclui vias de todo o estado.
        filtrados = [(ref, x, y, oeste <= x <= leste and sul <= y <= norte and dentro(x, y))
                     for ref, x, y in pontos]
        if not any(item[3] for item in filtrados):
            continue

        if tipo in RUAS_PRINCIPAIS and len(pontos) >= 2:
            visual = LineString([(x, y) for _, x, y in pontos]).intersection(municipio)
            if visual.geom_type in {"LineString", "MultiLineString"} and visual.length > 0.00012:
                fundo.append(feicao(visual.simplify(0.00012), classe="avenida"))

        if not caminhavel:
            continue
        sentido = tags.get("oneway:foot")
        membros = []
        for (u, ux, uy, u_ok), (v, vx, vy, v_ok) in zip(filtrados, filtrados[1:]):
            if not (u_ok and v_ok) or u in bloqueios or v in bloqueios or (ux, uy) == (vx, vy):
                continue
            nos[u], nos[v] = (ux, uy), (vx, vy)
            menor, maior = sorted((u, v))
            frente = 1 if menor == u else 2
            tras = 3 - frente
            flags = (frente if sentido != "-1" else 0) | (tras if sentido not in {"yes", "1", "true"} else 0)
            ligacoes[(menor, maior)] = ligacoes.get((menor, maior), 0) | flags
            membros.append(u)
        nome = tags.get("name")
        if nome and membros:
            nomes[nome].append(membros[len(membros) // 2])
    if not ligacoes:
        raise ValueError("O extrato OSM não contém vias caminháveis no município.")
    return nos, ligacoes, nomes, fundo

def sobreposicoes(linhas, poligonos, arvore, comprimentos):
    partes = [[] for _ in linhas]
    ids, geos = arvore.query(linhas, predicate="intersects")
    for i, j in zip(ids, geos):
        partes[i].append(int(j))
    for i, ids in enumerate(partes):
        if not ids:
            continue
        restante = linhas[i]
        valores = []
        for j in ids:
            poligono = poligonos[j]
            if poligono.covers(restante):
                comprimento = restante.length
                restante = None
            else:
                comprimento = restante.intersection(poligono).length
                restante = restante.difference(poligono)
            if comprimento > 0.00001:
                valores.append([j, comprimento / comprimentos[i]])
            if restante is None or restante.is_empty:
                break
        partes[i] = valores
    return partes

def criar_catalogo(bairros, nos, nomes, codigos, matriz):
    poligonos = [shapely.make_valid(shape(item["geometry"])) for item in bairros]
    arvore = shapely.STRtree(poligonos)
    busca = cKDTree(matriz[:, 2:])
    locais = []

    for nome, lat, lon in PONTOS + tuple((item["properties"]["nome"], ponto.y, ponto.x)
        for item, poligono in zip(bairros, poligonos) for ponto in [poligono.representative_point()]):
        distancia, no = busca.query(PROJETAR(lon, lat))
        if distancia <= 3000:
            locais.append({"nome": nome, "no": int(no)})

    ruas = set()
    for nome, membros in sorted(nomes.items()):
        for ref in membros:
            if ref not in codigos:
                continue
            achados = arvore.query(Point(nos[ref]), predicate="intersects")
            bairro = bairros[int(achados[0])]["properties"]["nome"] if len(achados) else ""
            if (nome, bairro) in ruas:
                continue
            ruas.add((nome, bairro))
            locais.append({"nome": f"{nome} · {bairro}" if bairro else nome, "no": codigos[ref]})
    return locais

def ler_microdados(arquivo, cisps, codigos):
    with ZipFile(arquivo) as pacote:
        csv_isp = next(nome for nome in pacote.namelist() if nome.lower().endswith(".csv"))
        with pacote.open(csv_isp) as dados, io.TextIOWrapper(dados, encoding="cp1252", newline="") as entrada:
            return agregar(entrada, PERIODO, set(cisps), set(codigos))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for argumento in ("osm", "municipio", "bairros", "cisp", "ocorrencias", "grade", "microdados"):
        parser.add_argument(f"--{argumento}", required=True, type=Path)
    parser.add_argument("--saida", type=Path, default=Path("docs/data"))
    args = parser.parse_args()
    args.saida.mkdir(parents=True, exist_ok=True)

    municipio = shapely.make_valid(unary_union([shape(f["geometry"]) for f in arquivo_json(args.municipio)["features"]]))
    bairros = arquivo_json(args.bairros)["features"]
    cisps = selecionar_cisps(args.ocorrencias)
    zonas = ler_cisps(args.cisp, cisps)
    indicadores = ler_indicadores(args.ocorrencias, zonas, cisps)
    nos, ligacoes, nomes, base = extrair_rede(args.osm, municipio)
    print(f"OSM bruto: {len(nos)} nós e {len(ligacoes)} trechos.", flush=True)
    base.append(feicao(municipio.simplify(0.0001), classe="municipio"))
    for area in indicadores:
        cisp = area["cisp"]
        poligono = shapely.transform(zonas[cisp], DESPROJETAR, interleaved=False).simplify(0.00012)
        base.append(feicao(poligono, classe="cisp", cisp=cisp, indice=area["indice"]))

    with tempfile.TemporaryDirectory() as tmp:
        celulas = ler_grade(extrair_shapefile(args.grade, Path(tmp)), municipio.bounds)

    zona_poligonos = [zonas[a["cisp"]] for a in indicadores]
    grade_poligonos = [c[1] for c in celulas]
    for poligono in zona_poligonos + grade_poligonos:
        shapely.prepare(poligono)
    arvore_cisp, arvore_grade = shapely.STRtree(zona_poligonos), shapely.STRtree(grade_poligonos)
    grade_codigos = [c[0] for c in celulas]
    hist, _ = ler_microdados(args.microdados, cisps, grade_codigos)
    max_cisp = max(a["densidade"] for a in indicadores)
    densidade_media = sum(a["casos"] for a in indicadores) / sum(a["area"] for a in indicadores)
    densidades = [a["densidade"] for a in indicadores]
    max_grade = max(max_cisp, max(hist.values()) / 0.04)

    ordenados = sorted(nos)
    codigos = {ref: i for i, ref in enumerate(ordenados)}
    lon, lat = np.array([nos[ref] for ref in ordenados]).T
    x, y = PROJETAR(lon, lat)
    matriz = np.stack((lat, lon, np.round(x, 3), np.round(y, 3)), axis=1)
    pares = sorted(ligacoes)
    arestas, trechos = [], []
    usados = set()
    municipal_m = shapely.transform(municipio, PROJETAR, interleaved=False)
    shapely.prepare(municipal_m)

    for inicio in range(0, len(pares), 30000):
        chaves = pares[inicio:inicio + 30000]
        ids = np.array([(codigos[u], codigos[v]) for u, v in chaves])
        linhas = shapely.linestrings(matriz[ids, 2:])
        metros = shapely.length(linhas)
        validos = np.flatnonzero((metros > 0) & shapely.covers(municipal_m, linhas))
        partes_cisp = sobreposicoes(linhas[validos], zona_poligonos, arvore_cisp, metros[validos])
        partes_grade = sobreposicoes(linhas[validos], grade_poligonos, arvore_grade, metros[validos])
        for idx, partes, quadrados in zip(validos, partes_cisp, partes_grade):
            u, v = ids[idx].tolist()
            longitud = math.ceil(metros[idx] * 1000) / 1000
            base_media = sum(densidades[j] * frac for j, frac in partes)
            base_media += densidade_media * max(0, 1 - sum(frac for _, frac in partes))
            observados = [(hist[grade_codigos[j]] / 0.04, frac)
                          for j, frac in quadrados if grade_codigos[j] in hist]
            detalhe = sum(d * f for d, f in observados) + base_media * max(0, 1 - sum(f for _, f in observados))
            exposicoes = [round(min(1, d / limite) * longitud, 6)
                          for d, limite in ((base_media, max_cisp), (detalhe, max_grade))]
            sentido = ligacoes[chaves[idx]]
            if sentido & 1:
                arestas.append([u, v, longitud, *exposicoes])
            if sentido & 2:
                arestas.append([v, u, longitud, *exposicoes])
            usados.update(j for j, _ in quadrados)
            trechos.append([u, v, [[j, round(frac, 7)] for j, frac in quadrados]])
        print(f"{inicio + len(chaves)}/{len(pares)} trechos cruzados.", flush=True)

    indices = sorted({no for aresta in arestas for no in aresta[:2]})
    novos = {velho: novo for novo, velho in enumerate(indices)}
    for aresta in arestas:
        aresta[:2] = [novos[aresta[0]], novos[aresta[1]]]
    for trecho in trechos:
        trecho[:2] = [novos[trecho[0]], novos[trecho[1]]]
    matriz = matriz[indices]
    locais = criar_catalogo(bairros, nos, nomes, {ref: novos[i] for ref, i in codigos.items() if i in novos}, matriz)

    ordem = sorted(usados)
    remapear = {antigo: novo for novo, antigo in enumerate(ordem)}
    for trecho in trechos:
        for parte in trecho[2]:
            parte[0] = remapear[parte[0]]
    oficiais = {grade_codigos[i]: hist[grade_codigos[i]] for i in ordem if grade_codigos[i] in hist}
    assert max(oficiais.values()) == max(hist.values()), "Confira a normalização após o recorte"
    grade = {
        "metros": 200,
        "celulas": {"type": "FeatureCollection", "features": [celulas[i][2] for i in ordem]},
        "historico": {"periodo": PERIODO, "contagens": oficiais},
    }
    grafo = {"periodo": PERIODO, "indicadores": indicadores, "limites": municipio.bounds,
             "nos": matriz.tolist(), "arestas": arestas}
    salvar(args.saida, "grafo-municipal.json.gz", grafo)
    salvar(args.saida, "grade-municipal.json.gz", grade)
    salvar(args.saida, "grade-municipal-trechos.json.gz", trechos)
    salvar(args.saida, "mapa-municipal.json.gz", {"type": "FeatureCollection", "features": base})
    salvar(args.saida, "locais-municipais.json.gz", locais)
    print(f"{len(indices)} nós, {len(arestas)} arestas, {len(ordem)} quadrículas e {len(locais)} locais.", flush=True)
    print(f"{sum(oficiais.values())} casos em {len(oficiais)} quadrículas da rede municipal.", flush=True)

if __name__ == "__main__":
    main()
