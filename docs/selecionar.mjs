export function normalizar(texto) {
  return texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

const PASSO = 0.003;

export function indexarNos(nos) {
  const grade = new Map();
  for (let no = 0; no < nos.length; no += 1) {
    const [lat, lon] = nos[no];
    const chave = `${Math.floor(lat / PASSO)}/${Math.floor(lon / PASSO)}`;
    const lista = grade.get(chave);
    if (lista) lista.push(no);
    else grade.set(chave, [no]);
  }
  return grade;
}

export function noMaisProximo(indice, nos, ponto, distanciaEntre) {
  let no = null;
  let distancia = Infinity;
  const x = Math.floor(ponto.lat / PASSO);
  const y = Math.floor(ponto.lng / PASSO);
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (const candidato of indice.get(`${x + dx}/${y + dy}`) ?? []) {
        const atual = distanciaEntre(ponto, nos[candidato].slice(0, 2));
        if (atual < distancia) {
          no = candidato;
          distancia = atual;
        }
      }
    }
  }
  return { no, distancia };
}

export function ligarBusca(campo, lista, catalogo, escolher, obterAtual, coordenada) {
  let opcoes = [];
  let destaque = -1;
  const procurar = (texto) => {
    const termo = normalizar(texto);
    if (termo.length < 2) return catalogo.slice(0, 8);
    const ponto = coordenada(texto);
    if (ponto) return [ponto];
    const termos = termo.split(/\s+/);
    const prefixos = [];
    const outros = [];
    for (const local of catalogo) {
      if (local.busca.startsWith(termo)) prefixos.push(local);
      else if (termos.every(palavra => local.busca.includes(palavra))) outros.push(local);
      if (prefixos.length >= 8) break;
    }
    return [...prefixos, ...outros].slice(0, 8);
  };

  function fechar() {
    lista.hidden = true;
    campo.setAttribute("aria-expanded", "false");
    campo.removeAttribute("aria-activedescendant");
  }

  function realcar(indice) {
    destaque = indice;
    for (const [i, item] of [...lista.children].entries()) item.setAttribute("aria-selected", String(i === indice));
    const atual = lista.children[indice];
    if (atual) {
      campo.setAttribute("aria-activedescendant", atual.id);
      atual.scrollIntoView({ block: "nearest" });
    }
  }

  function confirmar(local) {
    fechar();
    if (local) escolher(local);
    else campo.value = obterAtual();
  }

  function mostrar() {
    opcoes = procurar(campo.value === obterAtual() ? "" : campo.value);
    destaque = -1;
    campo.removeAttribute("aria-activedescendant");
    lista.replaceChildren(...opcoes.map((local, i) => {
      const item = document.createElement("li");
      item.id = `${lista.id}-${i}`;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", "false");
      item.textContent = local.nome;
      item.addEventListener("pointerdown", (evento) => evento.preventDefault());
      item.addEventListener("click", () => confirmar(local));
      return item;
    }));
    if (opcoes.length === 0) {
      const vazio = document.createElement("li");
      vazio.textContent = "Nenhum local encontrado. Você pode marcar no mapa.";
      vazio.className = "busca-vazia";
      lista.append(vazio);
    }
    lista.hidden = false;
    campo.setAttribute("aria-expanded", "true");
  }

  campo.addEventListener("focus", () => {
    campo.select();
    mostrar();
  });
  campo.addEventListener("input", mostrar);
  campo.addEventListener("blur", () => confirmar());
  campo.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") {
      evento.preventDefault();
      confirmar();
    } else if (evento.key === "Enter") {
      evento.preventDefault();
      confirmar(opcoes[destaque < 0 ? 0 : destaque]);
    } else if (evento.key === "ArrowDown" || evento.key === "ArrowUp") {
      evento.preventDefault();
      if (lista.hidden) mostrar();
      if (!opcoes.length) return;
      const seguinte = evento.key === "ArrowDown" ? destaque + 1 : destaque - 1;
      realcar(seguinte < 0 ? opcoes.length - 1 : seguinte % opcoes.length);
    }
  });
}
