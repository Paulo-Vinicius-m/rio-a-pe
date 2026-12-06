# Rio a Pé

Projeto da disciplina DCA3702 — Algoritmos e Estruturas de Dados II. O simulador compara rotas a pé no município do Rio de Janeiro com dados históricos de roubo a transeunte. A página abre na visão municipal com o exemplo entre as estações de metrô Flamengo e Botafogo.

- Para escolher a origem e o destino, busque um bairro, uma rua ou um ponto de referência, use os botões **Mapa** ou arraste os marcadores **A** e **B**.
- Use **Ver trajeto no mapa** para aproximar as duas rotas e **Ver município inteiro** para voltar à visão geral.
- Ajuste o peso do histórico e compare Dijkstra com A* pelo custo e pelo número de nós explorados.

## Executar

A página e os dados processados estão em `docs/`. Python 3 basta para iniciar o servidor local.

```bash
python -m http.server 3000 --directory docs
```

Abra `http://localhost:3000` em um navegador recente com suporte a descompressão gzip. A seleção de pontos, o cálculo das rotas e a comparação entre algoritmos rodam no navegador. Os arquivos municipais compactados são servidos pelo próprio repositório. A página usa o mapa-base online do OpenStreetMap e tem um fundo local com o limite municipal e as vias principais.

Para publicar no GitHub Pages, abra **Settings → Pages**, escolha **Deploy from a branch** e selecione a branch principal e a pasta `/docs`.

**Integrantes** — preencher com os nomes completos.

**Página** — [Rio a Pé no GitHub Pages](https://paulovinicius.me/rio-a-pe/).

**Vídeo** — inserir o link após a gravação.

## Grafo e custo

- O grafo dirigido inclui a rede de caminhada mapeada no OpenStreetMap dentro do limite municipal. O processamento considera permissões a pedestres e sentidos explícitos em `oneway:foot`. Componentes separados, como Paquetá, podem ter rotas internas. Uma viagem entre componentes sem conexão a pé retorna uma mensagem.
- A busca local reúne bairros da Prefeitura, nomes de vias do OpenStreetMap e pontos de referência. Escolhas no mapa e coordenadas no formato decimal `latitude, longitude` são encaixadas no nó caminhável mais próximo, até 120 metros.
- Na escala territorial, a densidade divide os casos registrados em 2025 pela área da CISP em km². A densidade média municipal é usada em partes fora dos polígonos das CISPs. As áreas e os comprimentos são calculados em SIRGAS 2000 / UTM 23S (EPSG:31983).
- Na grade de 200 m, a densidade divide a contagem por quadrícula pela área nominal de 0,04 km². Partes de arestas sem contagem usam a densidade média da própria aresta na escala territorial. Ambas as densidades são normalizadas pelo mesmo máximo na consulta por quadrículas. O custo é `metros da aresta + peso × exposição`.
- Dijkstra e A* usam a mesma fila de prioridade e o mesmo custo. Dijkstra usa heurística zero. A* usa a distância em linha reta na mesma projeção métrica. A penalidade é não negativa, e o comprimento de cada aresta é pelo menos a distância reta entre seus nós. A página conta os nós retirados da fila com custo válido, incluindo o destino.

O indicador descreve a exposição estimada a partir dos registros policiais, que estão sujeitos a subnotificação. A escala de 200 m agrega vários trechos de rua e tem o ano de 2025 como referência.

## Dados públicos e reprodução

- O grafo usa um extrato PBF do OpenStreetMap distribuído pela Geo2day. © OpenStreetMap contributors. O extrato e os dados derivados da rede são disponibilizados sob a Open Database License (ODbL). [Extrato do estado do Rio de Janeiro](https://geo2day.com/south_america/brazil/southeast/rio-de-janeiro.html) · [Licença do OpenStreetMap](https://www.openstreetmap.org/copyright)
- A Prefeitura do Rio fornece os limites do município e dos bairros. Os dados da versão municipal usam as camadas 0 e 4 do serviço. [Cartografia da Prefeitura](https://pgeo3.rio.rj.gov.br/arcgis/rest/services/Cartografia/Limites_administrativos/MapServer)
- A tabela por CISP usa `BaseDPEvolucaoMensalCisp.csv` e a variável `roubo_transeunte`. A cartografia usa `CISPkml.rar` e `celulas_200mshp.rar`. [Série mensal do ISP-RJ](https://www.ispdados.rj.gov.br/EstSeguranca.html) · [Cartografia do ISP-RJ](https://www.ispdados.rj.gov.br/Conteudo.html)
- As contagens de 200 m foram agregadas da extração **Casos e Vítimas de 06/12/2026**, filtrada por **roubo a transeunte**, tipo de contagem **casos**, município do Rio de Janeiro e **data de registro em 2025**. Foram associados 15.755 casos a 4.968 das 21.942 quadrículas que cruzam a malha municipal. A publicação inclui os totais anuais por quadrícula. [ISP Microdados](https://ispconecta.rj.gov.br/microdados/) · [Nota Técnica nº 4](https://www.ispdados.rj.gov.br/Arquivos/NotaTecnica4.pdf)
- Leaflet 1.9.4 é distribuído sob a licença BSD de 2 cláusulas. [Licença local](docs/vendor/leaflet/LICENSE)

Para gerar os arquivos municipais, use Python 3.11+ e a biblioteca de sistema `libarchive` para ler os RARs. Exporte as camadas municipais em GeoJSON com coordenadas WGS 84. O download dos microdados exige cadastro e aceite do termo de responsabilidade. As fontes podem receber revisões.

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python scripts/preparar_municipio.py \
  --osm dados/rio-de-janeiro.pbf \
  --municipio dados/limite-municipal.geojson \
  --bairros dados/bairros.geojson \
  --cisp dados/CISPkml.rar \
  --ocorrencias dados/BaseDPEvolucaoMensalCisp.csv \
  --grade dados/celulas_200mshp.rar \
  --microdados "dados/exportacao-isp.zip"
```

Em **Resolução do histórico**, é possível alternar para a escala de delegacia ou testar um CSV local de 2025 com as colunas `celula` e `contagem`, com `mes` e `ano` opcionais. O CSV é processado localmente no navegador. Um zero explícito significa zero registros informados naquela célula.

O [notebook de análise](notebooks/analise_rotas.ipynb) preserva o experimento original nas CISPs 9 e 10. Usa NetworkX para conferir o custo ótimo em um recorte menor e pode ser reproduzido com os arquivos originais em `docs/data/`.

## Declaração de uso de IA

O ChatGPT (Codex, baseado em GPT‑6) foi usado para interpretar o enunciado, localizar bases públicas, propor a modelagem e gerar o código, a página, o notebook e a documentação. Os pedidos foram feitos em linguagem natural. A validação incluiu a conferência das fontes e contagens, a comparação de custos entre algoritmos e testes de interação no Chromium. Antes da entrega, os integrantes devem registrar aqui a própria revisão e qualquer uso adicional de IA, inclusive no vídeo.
