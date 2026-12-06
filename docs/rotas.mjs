class FilaDePrioridade {
  itens = [];

  inserir(item) {
    let posicao = this.itens.length;
    this.itens.push(item);
    while (posicao > 0) {
      const pai = Math.floor((posicao - 1) / 2);
      if (this.itens[pai].prioridade <= item.prioridade) break;
      this.itens[posicao] = this.itens[pai];
      posicao = pai;
    }
    this.itens[posicao] = item;
  }

  retirar() {
    const primeiro = this.itens[0];
    const ultimo = this.itens.pop();
    if (this.itens.length === 0) return primeiro;

    let posicao = 0;
    while (2 * posicao + 1 < this.itens.length) {
      let filho = 2 * posicao + 1;
      const direito = filho + 1;
      if (direito < this.itens.length && this.itens[direito].prioridade < this.itens[filho].prioridade) {
        filho = direito;
      }
      if (this.itens[filho].prioridade >= ultimo.prioridade) break;
      this.itens[posicao] = this.itens[filho];
      posicao = filho;
    }
    this.itens[posicao] = ultimo;
    return primeiro;
  }
}

export function criarGrafo(dados) {
  const offsets = new Uint32Array(dados.nos.length + 1);
  for (const [origem] of dados.arestas) offsets[origem + 1] += 1;
  for (let no = 1; no < offsets.length; no += 1) offsets[no] += offsets[no - 1];
  const posicoes = offsets.slice();
  const vizinhos = new Uint32Array(dados.arestas.length);
  const metragem = new Float64Array(dados.arestas.length);
  const exposicaoCisp = new Float64Array(dados.arestas.length);
  const exposicaoGrade = new Float64Array(dados.arestas.length);
  for (const [origem, destino, metros, cisp, grade] of dados.arestas) {
    const i = posicoes[origem]++;
    vizinhos[i] = destino;
    metragem[i] = metros;
    exposicaoCisp[i] = cisp;
    exposicaoGrade[i] = grade ?? cisp;
  }
  return { nos: dados.nos, offsets, vizinhos, metragem, exposicaoCisp, exposicaoGrade };
}

export function trocarExposicaoGrade(grafo, arestas) {
  const posicoes = grafo.offsets.slice();
  for (const [origem, , , exposicao] of arestas) grafo.exposicaoGrade[posicoes[origem]++] = exposicao;
}

export function buscarRota(grafo, origem, destino, peso, algoritmo = "astar", modelo = "cisp") {
  const quantidade = grafo.nos.length;
  if (!Number.isInteger(origem) || !Number.isInteger(destino)
      || origem < 0 || destino < 0 || origem >= quantidade || destino >= quantidade) {
    throw new RangeError("Origem ou destino fora da rede.");
  }
  if (!Number.isFinite(peso) || peso < 0 || !["dijkstra", "astar"].includes(algoritmo)) {
    throw new RangeError("Peso ou algoritmo inválido.");
  }

  const [, , alvoX, alvoY] = grafo.nos[destino];
  function heuristica(no) {
    if (algoritmo === "dijkstra") return 0;
    const [, , x, y] = grafo.nos[no];
    return Math.hypot(alvoX - x, alvoY - y);
  }

  const custos = new Float64Array(quantidade).fill(Infinity);
  const anteriores = new Uint32Array(quantidade);
  const arestasAnteriores = new Uint32Array(quantidade);
  const exposicoes = modelo === "grade" ? grafo.exposicaoGrade : grafo.exposicaoCisp;
  const fila = new FilaDePrioridade();
  custos[origem] = 0;
  fila.inserir({ no: origem, custo: 0, prioridade: heuristica(origem) });

  let expandidos = 0;
  while (fila.itens.length > 0) {
    const atual = fila.retirar();
    if (atual.custo !== custos[atual.no]) continue;
    expandidos += 1;
    if (atual.no === destino) {
      const caminho = [destino];
      let metros = 0;
      let exposicao = 0;
      let no = destino;
      while (no !== origem) {
        const anterior = arestasAnteriores[no];
        metros += grafo.metragem[anterior];
        exposicao += exposicoes[anterior];
        no = anteriores[no];
        caminho.push(no);
      }
      return { caminho: caminho.reverse(), custo: atual.custo, metros, exposicao, expandidos };
    }

    for (let i = grafo.offsets[atual.no]; i < grafo.offsets[atual.no + 1]; i += 1) {
      const vizinho = grafo.vizinhos[i];
      const custo = atual.custo + (grafo.metragem[i] + peso * exposicoes[i]);
      if (custo >= custos[vizinho]) continue;
      custos[vizinho] = custo;
      anteriores[vizinho] = atual.no;
      arestasAnteriores[vizinho] = i;
      fila.inserir({
        no: vizinho,
        custo,
        prioridade: custo + heuristica(vizinho),
      });
    }
  }
  return null;
}
