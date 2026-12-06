"""Produz contagens anuais por célula a partir do ZIP de Casos e Vítimas do ISP."""
import argparse
import csv
import io
import json
import re
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

CAMPOS = {"ano", "mes", "municipio_fato", "titulo_do", "conteudo", "cisp", "controle", "celula"}
MESES = set("janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro".split())


def agregar(entrada, periodo, cisps, codigos):
    casos = csv.DictReader(entrada, delimiter=";")
    if CAMPOS - set(casos.fieldnames or []):
        raise ValueError("O CSV do ISP não contém as colunas esperadas do dicionário de Casos e Vítimas.")

    contagens = Counter()
    cobertura = Counter()
    controles = set()
    meses = set()
    for caso in casos:
        if (caso["ano"].strip() != str(periodo)
                or caso["municipio_fato"].strip().casefold() not in {"rio de janeiro (capital)", "rio de janeiro"}
                or caso["titulo_do"].strip().casefold() != "roubo a transeunte"
                or caso["conteudo"].strip().casefold() != "casos"):
            continue

        cisp = re.match(r"^\d+", caso["cisp"].strip())
        if not cisp or int(cisp.group()) not in cisps:
            continue

        controle = caso["controle"].strip()
        if not controle or controle in controles:
            raise ValueError(f"Controle ausente ou repetido na linha {casos.line_num}. Confira a exportação.")
        controles.add(controle)
        meses.add(caso["mes"].strip().casefold())

        celula = caso["celula"].strip()
        if celula in codigos:
            contagens[celula] += 1
            cobertura["na_grade"] += 1
        elif celula.isdecimal() and int(celula) != 0:
            cobertura["fora_do_recorte"] += 1
        else:
            cobertura["sem_codigo"] += 1

    if meses != MESES:
        raise ValueError(f"A exportação deve cobrir os 12 meses de {periodo} para as CISPs do projeto.")
    if not contagens:
        raise ValueError("Nenhuma contagem corresponde às quadrículas da rede de caminhada.")
    return contagens, cobertura


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exportacao", type=Path, help="ZIP baixado do painel ISP Microdados.")
    parser.add_argument("--grafo", type=Path, default=Path("docs/data/grafo.json"))
    parser.add_argument("--grade", type=Path, default=Path("docs/data/grade-200m.json"))
    parser.add_argument("--saida", type=Path, required=True, help="CSV agregado a ser gerado.")
    parser.add_argument("--encoding", default="cp1252", help="Codificação do CSV original.")
    args = parser.parse_args()

    grafo = json.loads(args.grafo.read_text(encoding="utf-8"))
    grade = json.loads(args.grade.read_text(encoding="utf-8"))
    cisps = {area["cisp"] for area in grafo["indicadores"]}
    codigos = {feicao["properties"]["celula"] for feicao in grade["celulas"]["features"]}
    periodo = grafo["periodo"]

    with ZipFile(args.exportacao) as pacote:
        nomes = [nome for nome in pacote.namelist() if Path(nome).name.casefold().startswith("base_casos_vitimas")
                 and nome.casefold().endswith(".csv")]
        if len(nomes) != 1:
            raise ValueError("O ZIP deve conter um único CSV chamado base_casos_vitimas.")
        with pacote.open(nomes[0]) as arquivo, io.TextIOWrapper(arquivo, encoding=args.encoding, newline="") as entrada:
            contagens, cobertura = agregar(entrada, periodo, cisps, codigos)

    with args.saida.open("w", encoding="utf-8", newline="") as destino:
        escritor = csv.writer(destino, delimiter=";", lineterminator="\n")
        escritor.writerow(["celula", "ano", "contagem"])
        escritor.writerows((codigo, periodo, total) for codigo, total in sorted(contagens.items()))

    print(f"{sum(cobertura.values())} casos nas CISPs do recorte em {periodo}.")
    print(f"{cobertura['na_grade']} casos em {len(contagens)} de {len(codigos)} quadrículas do mapa.")
    print(f"{cobertura['fora_do_recorte']} fora da grade publicada e {cobertura['sem_codigo']} sem código de célula.")


if __name__ == "__main__":
    main()
