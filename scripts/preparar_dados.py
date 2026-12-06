"""Gera os dados estáticos do mapa a partir de OpenStreetMap e ISP-RJ."""
import argparse
import csv
import json
import math
import tempfile
from collections import defaultdict
from datetime import date
from pathlib import Path
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET

import libarchive
import networkx as nx
from pyproj import Transformer
from shapely import make_valid, prepare, transform
from shapely.geometry import LineString, Point, Polygon, box, mapping
from shapely.ops import polygonize, unary_union

ISP = "https://www.ispdados.rj.gov.br/Arquivos/"
OSM = "https://api.openstreetmap.org/api/0.6/map"
BBOX = (-43.192, -22.957, -43.169, -22.928)
MAP_BBOX = (-43.192, -22.957, -43.164, -22.928)
QUADRANTES = (
    (-43.192, -22.957, -43.1805, -22.94975),
    (-43.192, -22.94975, -43.1805, -22.9425),
    (-43.1805, -22.957, -43.169, -22.9425),
    (-43.192, -22.9425, -43.1805, -22.928),
    (-43.1805, -22.9425, -43.169, -22.928),
)
CIRCUNSCRICOES = {9: "Flamengo e entorno", 10: "Botafogo e entorno"}
PERIODO = 2025
PROJETAR = Transformer.from_crs(4326, 31983, always_xy=True).transform
DESPROJETAR = Transformer.from_crs(31983, 4326, always_xy=True).transform
RUAS_A_PE = {
    "primary", "primary_link", "secondary", "secondary_link", "tertiary",
    "tertiary_link", "unclassified", "residential", "living_street", "service",
    "pedestrian", "track", "footway", "path", "steps", "corridor", "cycleway",
}
RUAS_PRINCIPAIS = {
    "motorway", "trunk", "primary", "primary_link", "secondary", "secondary_link",
}
SEM_ACESSO = {"no", "private", "customers", "delivery", "permit", "agricultural"}
PE_EXPLICITO = {"yes", "designated", "permissive"}
LOCAIS = (
    ("Metrô Flamengo", -22.9373653, -43.1778797),
    ("Metrô Botafogo", -22.9509272, -43.1842418),
    ("Praça São Salvador", -22.9340782, -43.1808857),
    ("Praia de Botafogo", -22.94512, -43.18126),
    ("Parque do Flamengo", -22.93510, -43.17224),
    ("Shopping RioSul", -22.95602, -43.17658),
    ("Entorno do Morro da Viúva", -22.94162, -43.17382),
    ("Praça Nicarágua", -22.9422119, -43.1771679),
)


def download(url, destino):
    pedido = Request(url, headers={"User-Agent": "DCA3702-Rotas-a-pe/1.0 (projeto academico)"})
    with urlopen(pedido, timeout=60) as resposta, destino.open("wb") as arquivo:
        while bloco := resposta.read(1024 * 1024):
            arquivo.write(bloco)


def extrair_kml(arquivo):
    if arquivo.suffix.lower() == ".kml":
        return ET.parse(arquivo)
    with libarchive.file_reader(str(arquivo)) as conteudo:
        for item in conteudo:
            if item.name.lower().endswith(".kml"):
                return ET.fromstring(b"".join(item.get_blocks()))
    raise ValueError("O arquivo de limites do ISP não contém um KML.")


def coordenadas_kml(elemento):
    return [tuple(map(float, parte.split(",")[:2])) for parte in elemento.text.split()]


def ler_cisps(arquivo, circunscricoes=CIRCUNSCRICOES):
    geometrias = {}
    for registro in extrair_kml(arquivo).findall(".//{*}Placemark"):
        identificador = registro.find('.//{*}SimpleData[@name="CISP"]')
        if identificador is None or not identificador.text.isdigit():
            continue
        cisp = int(identificador.text)
        if cisp not in circunscricoes:
            continue
        poligonos = []
        for poligono in registro.findall(".//{*}Polygon"):
            externa = poligono.find("./{*}outerBoundaryIs/{*}LinearRing/{*}coordinates")
            internas = poligono.findall("./{*}innerBoundaryIs/{*}LinearRing/{*}coordinates")
            poligonos.append(make_valid(Polygon(coordenadas_kml(externa), [
                coordenadas_kml(interna) for interna in internas
            ])))
        geometrias[cisp] = transform(unary_union(poligonos), PROJETAR, interleaved=False)
    if geometrias.keys() != circunscricoes.keys():
        raise ValueError("O arquivo não contém todos os polígonos esperados.")
    return geometrias


def ler_indicadores(arquivo, geometrias, circunscricoes=CIRCUNSCRICOES):
    registros = defaultdict(dict)
    codigos = {str(codigo) for codigo in circunscricoes}
    with arquivo.open(encoding="latin-1", newline="") as entrada:
        for linha in csv.DictReader(entrada, delimiter=";"):
            if linha["ano"] != str(PERIODO) or linha["cisp"] not in codigos:
                continue
            cisp, mes = int(linha["cisp"]), int(linha["mes"])
            casos = linha["roubo_transeunte"].strip()
            if mes in registros[cisp] or not casos.isdigit():
                raise ValueError(f"Registro duplicado ou inválido para a CISP {cisp}, mês {mes}.")
            registros[cisp][mes] = int(casos)

    indicadores = []
    for cisp, descricao in circunscricoes.items():
        if set(registros[cisp]) != set(range(1, 13)):
            raise ValueError(f"A CISP {cisp} não tem os 12 meses de {PERIODO}.")
        contagem = sum(registros[cisp].values())
        area = geometrias[cisp].area / 1_000_000
        indicadores.append({
            "cisp": cisp, "nome": descricao, "casos": contagem,
            "area": area, "densidade": contagem / area,
        })
    maior_densidade = max(item["densidade"] for item in indicadores)
    for item in indicadores:
        item["indice"] = item["densidade"] / maior_densidade if maior_densidade else 0
    return indicadores


def ler_osm(arquivos):
    nos, vias = {}, {}
    bloqueios = set()
    for arquivo in arquivos:
        raiz = ET.parse(arquivo).getroot()
        if raiz.tag != "osm" or raiz.find("node") is None:
            raise ValueError(f"Resposta sem nós do OpenStreetMap em {arquivo}.")
        for no in raiz.findall("node"):
            identificador = int(no.attrib["id"])
            nos[identificador] = (float(no.attrib["lon"]), float(no.attrib["lat"]))
            tags = {tag.attrib["k"]: tag.attrib["v"] for tag in no.findall("tag")}
            if tags.get("barrier") and not permite_acesso(tags):
                bloqueios.add(identificador)
        for via in raiz.findall("way"):
            referencias = [int(nd.attrib["ref"]) for nd in via.findall("nd")]
            tags = {tag.attrib["k"]: tag.attrib["v"] for tag in via.findall("tag")}
            vias[int(via.attrib["id"])] = (referencias, tags)
    return nos, vias, bloqueios


def permite_acesso(tags):
    acesso_pe = tags.get("foot")
    if acesso_pe in PE_EXPLICITO:
        return True
    return acesso_pe not in SEM_ACESSO and tags.get("access") not in SEM_ACESSO and tags.get("locked") != "yes"


def construir_grafo(nos, vias, bloqueios, geometrias, indicadores):
    recorte = box(*BBOX)
    zonas = [(geometrias[item["cisp"]], item["indice"]) for item in sorted(
        indicadores, key=lambda item: item["indice"], reverse=True
    )]
    cobertura = unary_union([zona for zona, _ in zonas])
    prepare(cobertura)
    grafo = nx.DiGraph()
    projetados = {}

    for referencias, tags in vias.values():
        if tags.get("highway") not in RUAS_A_PE or not permite_acesso(tags):
            continue
        if tags.get("highway") == "cycleway" and tags.get("foot") not in PE_EXPLICITO:
            continue
        sentido = tags.get("oneway:foot")
        for origem, destino in zip(referencias, referencias[1:]):
            if origem in bloqueios or destino in bloqueios:
                continue
            if origem not in nos or destino not in nos or origem == destino:
                continue
            for no in (origem, destino):
                if no not in projetados:
                    projetados[no] = PROJETAR(*nos[no])
            a, b = projetados[origem], projetados[destino]
            if a == b or not all(recorte.covers(Point(nos[no])) for no in (origem, destino)):
                continue
            trecho = LineString([a, b])
            if not cobertura.covers(trecho) and trecho.difference(cobertura).length > 0.05:
                continue
            restante = trecho
            exposicao = 0
            for poligono, indice in zonas:
                exposicao += restante.intersection(poligono).length * indice
                restante = restante.difference(poligono)
            if sentido != "-1":
                grafo.add_edge(origem, destino, metros=trecho.length, exposicao=exposicao)
            if sentido not in {"yes", "1", "true"}:
                grafo.add_edge(destino, origem, metros=trecho.length, exposicao=exposicao)

    if not grafo:
        raise ValueError("Nenhum trecho caminhável foi encontrado no recorte.")
    maior = max(nx.strongly_connected_components(grafo), key=len)
    return grafo.subgraph(maior).copy(), projetados


def arredondar(objeto):
    if isinstance(objeto, (tuple, list)):
        return [arredondar(item) for item in objeto]
    return round(objeto, 7)


def feicao(geometria, **propriedades):
    formato = mapping(geometria)
    formato["coordinates"] = arredondar(formato["coordinates"])
    return {"type": "Feature", "geometry": formato, "properties": propriedades}


def montar_mapa(nos, vias, geometrias):
    recorte = box(*MAP_BBOX)
    elementos, costa = [], []
    for referencias, tags in vias.values():
        if len(referencias) < 2 or any(no not in nos for no in referencias):
            continue
        pontos = [nos[no] for no in referencias]
        fechada = len(pontos) >= 4 and referencias[0] == referencias[-1]
        rodovia = tags.get("highway")
        classe = None
        if tags.get("natural") == "coastline":
            costa.append(LineString(pontos).intersection(recorte))
        elif fechada and (tags.get("leisure") in {"park", "garden", "recreation_ground", "pitch"}
                          or tags.get("natural") in {"wood", "scrub"}
                          or tags.get("landuse") in {"grass", "forest", "recreation_ground"}):
            classe = "parque"
        elif fechada and tags.get("building") not in {None, "no"}:
            classe = "edificio"
        elif rodovia in RUAS_PRINCIPAIS | RUAS_A_PE:
            classe = "avenida" if rodovia in RUAS_PRINCIPAIS else "rua"
            if rodovia in {"footway", "steps", "path", "corridor"}:
                classe = "caminho"
        if not classe:
            continue

        poligono = classe in {"parque", "edificio"}
        geometria = make_valid(Polygon(pontos)) if poligono else LineString(pontos)
        geometria = geometria.intersection(recorte).simplify(0.000004, preserve_topology=True)
        permitido = {"Polygon", "MultiPolygon"} if poligono else {"LineString", "MultiLineString"}
        if not geometria.is_empty and geometria.geom_type in permitido:
            elementos.append(feicao(geometria, classe=classe))

    mar = Point(-43.165, -22.937)
    for poligono in polygonize(unary_union([recorte.boundary, *costa])):
        if poligono.covers(mar) and poligono.area < recorte.area * 0.85:
            elementos.append(feicao(poligono.simplify(0.000008), classe="agua"))
    for cisp, poligono in geometrias.items():
        visivel = transform(poligono, DESPROJETAR, interleaved=False).intersection(recorte)
        elementos.append(feicao(visivel.simplify(0.000008), classe="cisp", cisp=cisp))

    return {"type": "FeatureCollection", "features": elementos}


def exportar(grafo, projetados, nos, indicadores, mapa, destino):
    indices = {no: j for j, no in enumerate(sorted(grafo))}
    coordenadas = [None] * len(indices)
    arestas = []
    for no, indice in indices.items():
        lon, lat = nos[no]
        x, y = projetados[no]
        coordenadas[indice] = [round(lat, 7), round(lon, 7), round(x, 3), round(y, 3)]
    for origem, alvo, pesos in sorted(grafo.edges(data=True)):
        u, v = indices[origem], indices[alvo]
        direto = math.dist(coordenadas[u][2:], coordenadas[v][2:])
        metros = math.ceil(max(pesos["metros"], direto) * 1000) / 1000
        arestas.append([u, v, metros, round(pesos["exposicao"], 4)])

    locais = []
    for nome, lat, lon in LOCAIS:
        x, y = PROJETAR(lon, lat)
        mais_proximo = min(indices, key=lambda no: math.dist((x, y), projetados[no]))
        locais.append({"nome": nome, "no": indices[mais_proximo]})

    grafo_json = {
        "periodo": PERIODO,
        "geradoEm": date.today().isoformat(),
        "indicadores": indicadores,
        "nos": coordenadas,
        "arestas": arestas,
        "locais": locais,
        "limites": MAP_BBOX,
    }
    destino.mkdir(parents=True, exist_ok=True)
    for nome, dados in (("grafo.json", grafo_json), ("mapa.geojson", mapa)):
        (destino / nome).write_text(json.dumps(dados, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(indices)} nós, {len(arestas)} arestas e {len(mapa['features'])} feições.")
    for item in indicadores:
        print(f"CISP {item['cisp']}: {item['casos']} casos / {item['area']:.2f} km² = índice {item['indice']:.3f}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--osm", type=Path, nargs="+", help="Arquivos OSM XML locais, um ou mais.")
    parser.add_argument("--cisp", type=Path, help="KML ou RAR do ISP em disco.")
    parser.add_argument("--ocorrencias", type=Path, help="CSV do ISP em disco.")
    parser.add_argument("--saida", type=Path, default=Path("docs/data"))
    args = parser.parse_args()

    with tempfile.TemporaryDirectory() as temporario:
        pasta = Path(temporario)
        cisp = args.cisp or pasta / "CISPkml.rar"
        ocorrencias = args.ocorrencias or pasta / "BaseDPEvolucaoMensalCisp.csv"
        if not args.cisp:
            download(f"{ISP}CISPkml.rar", cisp)
        if not args.ocorrencias:
            download(f"{ISP}BaseDPEvolucaoMensalCisp.csv", ocorrencias)
        arquivos_osm = args.osm or []
        if not arquivos_osm:
            for indice, quadrante in enumerate(QUADRANTES):
                arquivo = pasta / f"recorte-{indice}.osm"
                download(f"{OSM}?bbox={','.join(map(str, quadrante))}", arquivo)
                arquivos_osm.append(arquivo)

        geometrias = ler_cisps(cisp)
        indicadores = ler_indicadores(ocorrencias, geometrias)
        nos, vias, bloqueios = ler_osm(arquivos_osm)
        grafo, projetados = construir_grafo(nos, vias, bloqueios, geometrias, indicadores)
        mapa = montar_mapa(nos, vias, geometrias)
        exportar(grafo, projetados, nos, indicadores, mapa, args.saida)


if __name__ == "__main__":
    main()
