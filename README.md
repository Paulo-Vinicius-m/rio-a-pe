# Rio a Pé

Projeto da disciplina DCA3702 — Algoritmos e Estruturas de Dados II. O simulador compara rotas a pé no recorte de Flamengo e Botafogo, no município do Rio de Janeiro. A pessoa pode escolher pontos de referência, clicar no mapa e variar a penalidade associada ao histórico de roubos a transeunte.

## Executar

A página e os dados processados estão em `docs/`. Python 3 basta para iniciar o servidor local.

```bash
python -m http.server 3000 --directory docs
```

Abra `http://localhost:3000`. A página carrega a malha, o mapa e o Leaflet de arquivos do repositório. A seleção de pontos, o cálculo das rotas e a comparação entre algoritmos rodam no navegador.

Para publicar no GitHub Pages, abra **Settings → Pages**, escolha **Deploy from a branch** e selecione a branch principal e a pasta `/docs`.

**Integrantes** — preencher com os nomes completos.

**Página** — [Rio a Pé no GitHub Pages](https://paulovinicius.me/rio-a-pe/).

**Vídeo** — inserir o link após a gravação.

## Grafo e custo

- A rede dirigida tem nós e trechos de vias do OpenStreetMap. O script considera permissões de pedestres e sentido explícito em `oneway:foot`. A rede exibida para cálculo é o maior componente fortemente conectado com cobertura pelos polígonos das CISPs 9 e 10 dentro do recorte.
- Para cada CISP, o índice divide a contagem de roubos a transeunte registrados em 2025 pela área em km² e normaliza pela maior densidade entre as duas circunscrições. A área foi calculada em SIRGAS 2000 / UTM 23S (EPSG:31983) a partir do mesmo KML usado para o cruzamento. A planilha de áreas publicada pelo ISP informa valores diferentes para essas duas CISPs. O histórico de mudanças consultado não lista as CISPs 9 ou 10.
- A exposição de uma aresta é a soma de `metros dentro de cada CISP × índice da CISP`. Seu custo é `metros da aresta + peso × exposição`. A política para trechos na divisa usa o maior índice no pedaço com dupla cobertura. Trechos sem cobertura suficiente ficam fora da rede calculável.
- Dijkstra e A* usam a mesma fila de prioridade e o mesmo custo. Dijkstra usa heurística zero. A* usa a distância em linha reta nas mesmas coordenadas projetadas do cálculo das arestas. A penalidade é não negativa e o comprimento exportado de cada aresta é pelo menos a distância reta entre seus nós. Assim, a heurística fornece um limite inferior consistente.
- A página conta os nós retirados da fila com custo válido, incluindo o destino, e usa as mesmas regras nos dois algoritmos. Caminhos diferentes podem empatar no custo.

Os dados do ISP são agregados por área de delegacia e pela data do registro da ocorrência. O indicador está sujeito a subnotificação e só distingue áreas com valores diferentes. Ele descreve a exposição estimada pelo modelo para fins didáticos. As coordenadas escolhidas são encaixadas no nó caminhável mais próximo, até 90 metros para escolhas feitas no mapa.

## Dados públicos e reprodução

- O mapa e a malha vêm da API pública do OpenStreetMap. © OpenStreetMap contributors. O extrato e os dados derivados da rede são disponibilizados sob a Open Database License (ODbL). [Licença do OpenStreetMap](https://www.openstreetmap.org/copyright)
- A tabela de ocorrências usa o arquivo `BaseDPEvolucaoMensalCisp.csv` e a variável `roubo_transeunte`. [Série mensal e dicionário do ISP-RJ](https://www.ispdados.rj.gov.br/EstSeguranca.html)
- Os polígonos vêm do KML `CISPkml.rar`, com os limites disponibilizados para 2026. [Cartografia e alterações territoriais do ISP-RJ](https://www.ispdados.rj.gov.br/Conteudo.html)
- Leaflet 1.9.4 é distribuído sob a licença BSD de 2 cláusulas. [Licença local](docs/vendor/leaflet/LICENSE)

Para regenerar o mapa, use Python 3.11+ e a biblioteca de sistema `libarchive` para ler o RAR oficial. A regeneração consulta as versões atuais dos arquivos públicos, que podem receber revisões.

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python scripts/preparar_dados.py
```

Use `--osm`, `--cisp` e `--ocorrencias` para passar cópias locais das fontes. O arquivo `docs/data/grafo.json` contém nós, arestas, pontos de referência e indicadores. O arquivo `docs/data/mapa.geojson` contém as feições do mapa.

O [notebook de análise](notebooks/analise_rotas.ipynb) lê o grafo exportado e usa NetworkX para conferir o custo ótimo e comparar o resultado em vários pesos.

## Resolução de 200 m

A página abre com a grade oficial do ISP no recorte de caminhada. O arquivo `docs/data/grade-200m.json` reúne as geometrias, as frações dos trechos e as contagens anuais agregadas por célula. Para regenerar as geometrias e frações, rode `python scripts/preparar_grade.py` depois de atualizar o grafo. Use `--grade` para passar o RAR oficial ou o shapefile extraído. [Grade do ISP](https://www.ispdados.rj.gov.br/Conteudo.html) · [Nota Técnica nº 4](https://www.ispdados.rj.gov.br/Arquivos/NotaTecnica4.pdf)

A extração de **Casos e Vítimas de 06/12/2026** foi filtrada por **roubo a transeunte**, tipo de contagem **casos**, município do Rio de Janeiro, CISPs 9 e 10 e **data de registro em 2025**. Dos 1.379 casos dessas duas CISPs, 813 foram associados às 132 quadrículas com contagem na rede de caminhada, 349 foram geocodificados fora da grade exibida e 217 vieram sem código de célula. As 49 quadrículas sem contagem usam o histórico da CISP no cálculo. A publicação inclui apenas os totais anuais por célula do recorte. [ISP Microdados](https://ispconecta.rj.gov.br/microdados/)

A exposição usa a densidade de registros por quadrícula, calculada sobre a área nominal de 0,04 km². Partes de arestas sem contagem usam a densidade média da aresta no modelo por CISP. Ambas as densidades são normalizadas pelo mesmo máximo na consulta por quadrículas. Para comparar as escalas ou testar outro conjunto de contagens no navegador, abra **Resolução do histórico**. O CSV local deve ter `celula` e `contagem`, com `mes` e `ano` opcionais. Um zero explícito nesse CSV significa zero registros na quadrícula.

Para reproduzir as contagens publicadas, baixe a exportação de **Casos e Vítimas** no ISP Microdados. O painel exige cadastro e aceite do termo de responsabilidade. Passe o ZIP ao agregador Python e incorpore o CSV resultante com Node.js.

```bash
python scripts/agregar_microdados.py caminho/exportacao-isp.zip --saida /tmp/contagens.csv
node scripts/incorporar_contagens.mjs /tmp/contagens.csv
```

## Declaração de uso de IA

Nesta etapa, o ChatGPT (Codex, baseado em GPT‑6) foi usado para interpretar o enunciado, localizar as bases públicas, propor a modelagem e gerar a primeira versão do código, da página, do notebook e da documentação. Os pedidos foram feitos em linguagem natural. A validação desta versão incluiu a verificação dos arquivos públicos, a comparação de custos com NetworkX e testes de interação no Chromium. Antes da entrega, os integrantes devem registrar aqui a própria revisão e qualquer uso adicional de IA, inclusive no vídeo.
