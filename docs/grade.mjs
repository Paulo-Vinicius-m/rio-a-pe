// O CSV contém apenas totais por célula e, opcionalmente, mês e ano.
export function lerContagens(texto, codigosDoMapa, periodo) {
  const linhas = texto.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const delimitador = linhas[0].includes(";") ? ";" : ",";
  const separar = (linha) => linha.split(delimitador).map((valor) => valor.trim().replace(/^"(.*)"$/, "$1").trim());
  const campos = separar(linhas[0]).map((campo) => campo.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase());
  const colunaCelula = campos.indexOf("celula");
  const colunaContagem = campos.indexOf("contagem");
  const colunaMes = campos.indexOf("mes");
  const colunaAno = campos.indexOf("ano");
  if (colunaCelula < 0 || colunaContagem < 0 || new Set(campos).size !== campos.length
      || campos.some((campo) => !["celula", "contagem", "mes", "ano"].includes(campo))) {
    throw new Error("Use um CSV agregado com as colunas celula e contagem. As colunas mes e ano são opcionais.");
  }

  const contagens = new Map();
  const registros = new Set();
  for (let indice = 1; indice < linhas.length; indice += 1) {
    if (!linhas[indice].trim()) continue;
    const valores = separar(linhas[indice]);
    const codigo = valores[colunaCelula];
    const valor = valores[colunaContagem];
    const quantidade = Number(valor);
    const mes = valores[colunaMes];
    if (valores.length !== campos.length || !/^\d*$/.test(codigo) || !/^\d+$/.test(valor)
        || !Number.isSafeInteger(quantidade) || (colunaMes >= 0 && !/^(0?[1-9]|1[0-2])$/.test(mes))
        || (colunaAno >= 0 && valores[colunaAno] !== String(periodo))) {
      throw new Error(`A linha ${indice + 1} tem um campo inválido. Use contagens inteiras de ${periodo}.`);
    }
    if (!codigosDoMapa.has(codigo)) continue;
    const chave = colunaMes >= 0 ? `${codigo}/${Number(mes)}` : codigo;
    if (registros.has(chave)) throw new Error(`A linha ${indice + 1} repete a célula ou o mês.`);
    registros.add(chave);
    const total = (contagens.get(codigo) ?? 0) + quantidade;
    if (!Number.isSafeInteger(total)) throw new Error(`A contagem da linha ${indice + 1} é grande demais.`);
    contagens.set(codigo, total);
  }
  if (contagens.size === 0) {
    throw new Error("O arquivo não contém contagens para células que cruzam a malha de caminhada.");
  }
  return contagens;
}

export function lerContagensPublicadas(grade, periodo) {
  const historico = grade.historico;
  if (historico.periodo !== periodo || typeof historico.contagens !== "object"
      || historico.contagens === null || Array.isArray(historico.contagens)) {
    throw new Error("Formato ou período incompatível com a grade.");
  }
  const codigos = new Set(grade.celulas.features.map(({ properties }) => properties.celula));
  const contagens = new Map(Object.entries(historico.contagens));
  if (!contagens.size || [...contagens].some(([codigo, valor]) =>
    !codigos.has(codigo) || !Number.isSafeInteger(valor) || valor < 0)) {
    throw new Error("As contagens publicadas não correspondem às células do mapa.");
  }
  return contagens;
}

function chaveTrecho(u, v) {
  return u < v ? `${u}/${v}` : `${v}/${u}`;
}

export function arestasComGrade(dados, grade, contagens) {
  const trechos = new Map(grade.trechos.map(([u, v, partes]) => [chaveTrecho(u, v), partes]));
  const areaCelula = (grade.metros / 1000) ** 2;
  const maiorDensidadeCisp = Math.max(...dados.indicadores.map((area) => area.densidade));
  const densidades = grade.celulas.features.map(({ properties }) =>
    contagens.has(properties.celula) ? contagens.get(properties.celula) / areaCelula : null);
  const maiorDensidade = Math.max(maiorDensidadeCisp, ...densidades);

  return dados.arestas.map(([u, v, metros, exposicaoCisp]) => {
    const partes = trechos.get(chaveTrecho(u, v));
    if (!partes) throw new Error("A grade corresponde a outra versão do grafo.");
    if (maiorDensidade === 0) return [u, v, metros, 0];

    let fracaoSemContagem = 1;
    let densidadeObservada = 0;
    for (const [indice, fracao] of partes) {
      const densidade = densidades[indice];
      if (densidade === null) continue;
      const peso = Math.min(fracao, fracaoSemContagem);
      densidadeObservada += peso * densidade;
      fracaoSemContagem -= peso;
    }
    // A parte sem contagem conserva a densidade média da aresta no modelo por CISP.
    const exposicao = (metros * densidadeObservada
      + fracaoSemContagem * exposicaoCisp * maiorDensidadeCisp) / maiorDensidade;
    return [u, v, metros, Math.min(exposicao, metros)];
  });
}
