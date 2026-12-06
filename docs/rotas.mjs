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
  const vizinhos = dados.nos.map(() => []);
  for (const [origem, destino, metros, exposicao] of dados.arestas) {
    vizinhos[origem].push({ destino, metros, exposicao });
  }
  return { nos: dados.nos, vizinhos };
}

export function buscarRota(grafo, origem, destino, peso, algoritmo = "astar") {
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
  const anteriores = new Array(quantidade);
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
        const anterior = anteriores[no];
        metros += anterior.aresta.metros;
        exposicao += anterior.aresta.exposicao;
        no = anterior.no;
        caminho.push(no);
      }
      return { caminho: caminho.reverse(), custo: atual.custo, metros, exposicao, expandidos };
    }

    for (const aresta of grafo.vizinhos[atual.no]) {
      const custo = atual.custo + (aresta.metros + peso * aresta.exposicao);
      if (custo >= custos[aresta.destino]) continue;
      custos[aresta.destino] = custo;
      anteriores[aresta.destino] = { no: atual.no, aresta };
      fila.inserir({
        no: aresta.destino,
        custo,
        prioridade: custo + heuristica(aresta.destino),
      });
    }
  }
  return null;
}
