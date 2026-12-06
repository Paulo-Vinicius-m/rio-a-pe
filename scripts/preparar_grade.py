"""Cruza a grade oficial de 200 m do ISP com as arestas do grafo exportado."""
import argparse
import json
import tempfile
from pathlib import Path

import libarchive
import shapefile
from pyproj import CRS, Transformer
from shapely import STRtree, make_valid, transform
from shapely.geometry import LineString, shape

from preparar_dados import ISP, download, feicao


def extrair_shapefile(arquivo, pasta):
    if arquivo.suffix.lower() == ".shp":
        return arquivo

    extensoes = {".shp", ".shx", ".dbf", ".prj"}
    with libarchive.file_reader(str(arquivo)) as conteudo:
        for item in conteudo:
            nome = Path(item.pathname)
            extensao = nome.suffix.lower()
            if nome.stem.lower() != "celulas_200m" or extensao not in extensoes:
                continue
            with (pasta / f"celulas_200m{extensao}").open("wb") as destino:
                for bloco in item.get_blocks():
                    destino.write(bloco)

    shp = pasta / "celulas_200m.shp"
    if any(not shp.with_suffix(extensao).is_file() for extensao in extensoes):
        raise ValueError("O arquivo não contém o shapefile oficial completo da grade.")
    return shp


def ler_grade(shp, limites):
    crs = CRS.from_wkt(shp.with_suffix(".prj").read_text(encoding="utf-8"))
    da_web = Transformer.from_crs(4326, crs, always_xy=True)
    projetar = Transformer.from_crs(crs, 31983, always_xy=True).transform
    para_web = Transformer.from_crs(crs, 4326, always_xy=True).transform
    faixas = da_web.transform_bounds(*limites)
    celulas = []

    with shapefile.Reader(str(shp)) as leitor:
        for registro in leitor.iterShapeRecords(fields=["celula"], bbox=faixas):
            poligono = make_valid(shape(registro.shape.__geo_interface__))
            codigo = str(registro.record["celula"])
            celulas.append((
                codigo,
                transform(poligono, projetar, interleaved=False),
                feicao(transform(poligono, para_web, interleaved=False), celula=codigo),
            ))
    if not celulas:
        raise ValueError("A grade não contém células no recorte do grafo.")
    return sorted(celulas, key=lambda item: item[0])


def cruzar_arestas(grafo, celulas):
    poligonos = [item[1] for item in celulas]
    arvore = STRtree(poligonos)
    trechos = {}

    for u, v, *_ in grafo["arestas"]:
        origem, destino = sorted((u, v))
        chave = (origem, destino)
        if chave in trechos:
            continue
        linha = LineString([grafo["nos"][no][2:] for no in chave])
        restante = linha
        partes = []

        for i in sorted(arvore.query(linha, predicate="intersects")):
            comprimento = restante.intersection(poligonos[i]).length
            # Uma aresta ao longo de uma divisa pertence a uma célula só.
            if comprimento > 1e-5:
                partes.append([int(i), round(comprimento / linha.length, 8)])
                restante = restante.difference(poligonos[i])
        trechos[chave] = partes

    usados = sorted({i for partes in trechos.values() for i, _ in partes})
    if not usados:
        raise ValueError("A grade não cruza as arestas do grafo.")
    ordem = {antigo: novo for novo, antigo in enumerate(usados)}
    return {
        "metros": 200,
        "celulas": {"type": "FeatureCollection", "features": [celulas[i][2] for i in usados]},
        "trechos": [
            [u, v, [[ordem[i], fracao] for i, fracao in partes]]
            for (u, v), partes in sorted(trechos.items())
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--grade", type=Path, help="RAR oficial ou shapefile extraído.")
    parser.add_argument("--grafo", type=Path, default=Path("docs/data/grafo.json"))
    parser.add_argument("--saida", type=Path, default=Path("docs/data/grade-200m.json"))
    args = parser.parse_args()

    grafo = json.loads(args.grafo.read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory() as temporario:
        pasta = Path(temporario)
        arquivo = args.grade or pasta / "celulas_200mshp.rar"
        if not args.grade:
            download(f"{ISP}celulas_200mshp.rar", arquivo)
        shp = extrair_shapefile(arquivo, pasta)
        grade = cruzar_arestas(grafo, ler_grade(shp, grafo["limites"]))

    args.saida.parent.mkdir(parents=True, exist_ok=True)
    args.saida.write_text(json.dumps(grade, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(grade['celulas']['features'])} quadrículas e {len(grade['trechos'])} trechos da malha.")


if __name__ == "__main__":
    main()
