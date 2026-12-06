import { buscarRota, criarGrafo, trocarExposicaoGrade } from "./rotas.mjs";
import { arestasComGrade, lerContagens, lerContagensPublicadas } from "./grade.mjs";
import { indexarNos, ligarBusca, noMaisProximo, normalizar } from "./selecionar.mjs";

const L = window.L;
const el = (id) => document.getElementById(id);
const digitos = new Intl.NumberFormat("pt-BR");
const umDecimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const km = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pesoPt = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const campos = { origem: el("origem"), destino: el("destino") };
const exemplo = { origem: "Metrô Flamengo", destino: "Metrô Botafogo", peso: 2 };
const cores = ["#f3d991", "#edb65f", "#dc8c3b", "#cf6743", "#af403d", "#8c2533", "#681625"];
const estado = { origem: null, destino: null, peso: 2, modelo: "cisp", marcando: false };

let dados, locais, grafo, indice, mapa, municipio, areas, marcadores, linhas;
let grade, camadaGrade, celulas = [], contagens = new Map(), maxContagem = 1, fonteGrade = "";
let rotas = [], recalculo;

async function lerDados(nome) {
  const resposta = await fetch(`./data/${nome}.json.gz`);
  if (!resposta.ok || !resposta.body) throw new Error(`Falha ao ler ${nome}: HTTP ${resposta.status}.`);
  const comprimido = resposta.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(comprimido).json();
}

function distancia(metros) {
  return metros < 1000 ? `${digitos.format(Math.round(metros))} m` : `${km.format(metros / 1000)} km`;
}

function latLng(no) {
  return grafo.nos[no].slice(0, 2);
}

function cor(valor) {
  return cores[Math.round(Math.sqrt(valor) * (cores.length - 1))];
}

function desenharMapa(geojson) {
  const municipios = geojson.features.filter((feicao) => feicao.properties.classe === "municipio");
  const base = L.geoJSON(municipios, {
    pane: "base", interactive: false, color: "#a3b6a6", fillColor: "#e9eee4", fillOpacity: 1, weight: 1,
  });
  municipio = base.getBounds();
  mapa = L.map("mapa", {
    preferCanvas: true,
    zoomControl: false,
    zoomSnap: .25,
    minZoom: 9,
    maxZoom: 18,
    maxBounds: municipio.pad(.34),
    maxBoundsViscosity: .78,
    scrollWheelZoom: false,
  });
  mapa.attributionControl.setPrefix(false);
  mapa.attributionControl.addAttribution('<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>');
  L.control.zoom({ position: "topright", zoomInTitle: "Aproximar", zoomOutTitle: "Afastar" }).addTo(mapa);
  for (const [nome, ordem] of Object.entries({ base: 240, vias: 245, tiles: 250, limite: 355, cisp: 390, grade: 395, rotas: 420 })) {
    const pane = mapa.createPane(nome);
    pane.style.zIndex = ordem;
    pane.style.pointerEvents = nome === "grade" ? "auto" : "none";
  }

  base.addTo(mapa);
  L.geoJSON(geojson, {
    filter: (feicao) => feicao.properties.classe === "avenida",
    pane: "vias", interactive: false, color: "#fff", opacity: .94, weight: 1.2,
  }).addTo(mapa);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    pane: "tiles", maxZoom: 19, keepBuffer: 1, updateWhenIdle: true,
  }).addTo(mapa);
  L.geoJSON(municipios, {
    pane: "limite", interactive: false, color: "#376f64", fill: false, weight: 1.5, dashArray: "4 4",
  }).addTo(mapa);
  areas = L.geoJSON(geojson, {
    filter: (feicao) => feicao.properties.classe === "cisp",
    style: (feicao) => ({ color: "#875f50", fillColor: cor(feicao.properties.indice), fillOpacity: .38, weight: 1 }),
    pane: "cisp", interactive: false,
  });

  marcadores = L.layerGroup().addTo(mapa);
  linhas = L.layerGroup().addTo(mapa);
  mapa.on("click", (evento) => {
    if (indice) escolherNoNoMapa(evento.latlng, el("modo-mapa").value);
  });
  mapa.on("moveend", atualizarGradeVisivel);
  new ResizeObserver(() => mapa.invalidateSize({ pan: false })).observe(el("mapa"));
  verMunicipio();
}

function limitesCelula({ geometry }) {
  const limites = L.latLngBounds();
  function visitar(coords) {
    if (typeof coords[0] === "number") limites.extend([coords[1], coords[0]]);
    else for (const parte of coords) visitar(parte);
  }
  visitar(geometry.coordinates);
  return limites;
}

function atualizarGradeVisivel() {
  if (!camadaGrade || el("camada-mapa").value !== "grade") return;
  const vista = mapa.getBounds().pad(.12);
  const verVazias = mapa.getZoom() >= 13;
  camadaGrade.clearLayers().addData(celulas
    .filter(({ feicao, limites }) => (verVazias || contagens.has(feicao.properties.celula)) && vista.intersects(limites))
    .map(({ feicao }) => feicao));
}

function aplicarCamada() {
  const tipo = el("camada-mapa").value;
  for (const [nome, camada] of [["cisp", areas], ["grade", camadaGrade]]) {
    if (!camada) continue;
    if (tipo === nome) camada.addTo(mapa);
    else camada.remove();
  }
  el("legenda-cisp").hidden = tipo !== "cisp";
  el("legenda-grade").hidden = tipo !== "grade";
  el("legenda-grade-vazia").hidden = contagens.size > 0;
  el("legenda-grade-contagens").hidden = contagens.size === 0;
  atualizarGradeVisivel();
}

function mudarModelo() {
  estado.modelo = el("modelo-risco").value;
  const fino = estado.modelo === "grade";
  el("resolucao-ativa").textContent = fino ? "Grade de 200 m" : "Por delegacia";
  el("fonte-modelo").textContent = fino ? fonteGrade : `ISP-RJ · Registros de ${dados.periodo}`;
  el("camada-mapa").value = fino ? "grade" : "cisp";
  aplicarCamada();
  atualizarRotas();
}

function ativarContagens(valores, fonte) {
  contagens = valores;
  maxContagem = Math.max(1, ...contagens.values());
  fonteGrade = fonte;
  const mensagem = el("situacao-grade");
  mensagem.dataset.erro = "false";
  mensagem.textContent = `${digitos.format(contagens.size)} de ${digitos.format(celulas.length)} quadrículas com contagem. Trechos sem contagem usam o histórico territorial.`;
  el("seletor-resolucao").hidden = false;
  el("modelo-risco").value = "grade";
  mudarModelo();
}

async function importarContagens(evento) {
  const campo = evento.currentTarget;
  const arquivo = campo.files[0];
  if (!arquivo) return;
  const mensagem = el("situacao-grade");
  campo.disabled = true;
  try {
    if (arquivo.size > 5_000_000) throw new Error("O CSV agregado deve ter até 5 MB.");
    const codigos = new Set(celulas.map(({ feicao }) => feicao.properties.celula));
    const novasContagens = lerContagens(await arquivo.text(), codigos, dados.periodo);
    mensagem.textContent = "Cruzando as contagens com a rede de caminhada…";
    const trechos = await lerDados("grade-municipal-trechos");
    const novasArestas = arestasComGrade(dados, { ...grade, trechos }, novasContagens);
    trocarExposicaoGrade(grafo, novasArestas);
    ativarContagens(novasContagens, `ISP-RJ · CSV local de ${dados.periodo}`);
  } catch (erro) {
    mensagem.dataset.erro = "true";
    mensagem.textContent = erro.message;
    campo.value = "";
  } finally {
    campo.disabled = false;
  }
}

async function carregarGrade() {
  const mensagem = el("situacao-grade");
  try {
    grade = await lerDados("grade-municipal");
    celulas = grade.celulas.features.map(feicao => ({ feicao, limites: limitesCelula(feicao) }));
    camadaGrade = L.geoJSON(null, {
      pane: "grade",
      style: ({ properties }) => {
        const total = contagens.get(properties.celula);
        return total === undefined
          ? { color: "#5a7368", weight: .8, opacity: .58, dashArray: "3 4", fillOpacity: 0 }
          : { color: "#783c32", weight: .75, opacity: .58, fillColor: cor(total / maxContagem), fillOpacity: .51 };
      },
      onEachFeature: (feicao, camada) => camada.bindTooltip(() => {
        const codigo = feicao.properties.celula;
        const total = contagens.get(codigo);
        const rotulo = document.createElement("span");
        rotulo.textContent = total === undefined ? `Célula ${codigo} · sem contagem`
          : `Célula ${codigo} · ${digitos.format(total)} ${total === 1 ? "registro" : "registros"}`;
        return rotulo;
      }, { sticky: true, direction: "top" }),
    });
    el("camada-mapa").querySelector('[value="grade"]').disabled = false;
    el("contagens-grade").disabled = false;
    const contagensPublicadas = lerContagensPublicadas(grade, dados.periodo);
    ativarContagens(contagensPublicadas, `ISP-RJ · Grade de 200 m · ${dados.periodo}`);
    el("instrucao-grade").textContent = `As contagens do ISP de ${dados.periodo} já estão no mapa. Você pode testar outro CSV com as colunas celula e contagem no navegador.`;
  } catch (erro) {
    console.error(erro);
    mensagem.dataset.erro = "true";
    mensagem.textContent = "Falha ao carregar a grade de 200 m. O histórico por delegacia continua disponível.";
  }
}

function noPerto(ponto) {
  return noMaisProximo(indice, grafo.nos, ponto, (a, b) => mapa.distance(a, b));
}

function coordenadaBusca(texto) {
  const numeros = texto.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)$/);
  if (!numeros) return null;
  const lat = Number(numeros[1]), lng = Number(numeros[2]);
  if (!municipio.contains([lat, lng])) return null;
  const { no, distancia: metros } = noPerto({ lat, lng });
  return metros <= 120 ? { no, nome: `${lat.toFixed(5)}, ${lng.toFixed(5)}` } : null;
}

function sinalizarMarcacao(tipo, ativo) {
  estado.marcando = ativo;
  el("modo-mapa").value = tipo;
  el("mapa").classList.toggle("marcando", ativo);
  for (const nome of Object.keys(campos)) el(`marcar-${nome}`).setAttribute("aria-pressed", String(ativo && nome === tipo));
  const aviso = el("aviso-mapa");
  aviso.hidden = !ativo;
  aviso.textContent = tipo === "origem" ? "Clique na rede de caminhada para marcar a origem." : "Clique na rede de caminhada para marcar o destino.";
}

function guardarLocal(tipo, local, enquadrar = false) {
  estado[tipo] = local;
  campos[tipo].value = local.nome;
  atualizarRotas();
  if (enquadrar) ajustarEnquadramento();
}

function escolherNoNoMapa(ponto, tipo) {
  const proximo = noPerto(ponto);
  if (proximo.distancia > 120) {
    const mensagem = el("aviso-mapa");
    mensagem.textContent = "Aproxime o mapa e escolha um ponto perto de uma via caminhável.";
    mensagem.hidden = false;
    renderizarMarcadores();
    return;
  }
  const [lat, lon] = latLng(proximo.no);
  guardarLocal(tipo, { no: proximo.no, nome: `${lat.toFixed(5)}, ${lon.toFixed(5)}` });
  sinalizarMarcacao(tipo === "origem" ? "destino" : "origem", estado.marcando && tipo === "origem");
}

function verMunicipio() {
  mapa.fitBounds(municipio, { padding: [15, 23], animate: false });
}

function ajustarEnquadramento() {
  const pontos = L.latLngBounds([latLng(estado.origem.no), latLng(estado.destino.no)]);
  for (const rota of rotas) for (const no of rota.caminho) pontos.extend(latLng(no));
  mapa.fitBounds(pontos, {
    paddingTopLeft: [38, 84], paddingBottomRight: [38, 51], maxZoom: 16, animate: false,
  });
}

function restaurarExemplo(enquadrar) {
  estado.peso = exemplo.peso;
  for (const tipo of Object.keys(campos)) {
    estado[tipo] = locais.find((local) => local.nome === exemplo[tipo]) ?? locais[0];
    campos[tipo].value = estado[tipo].nome;
  }
  el("peso").value = estado.peso;
  sinalizarMarcacao("origem", false);
  atualizarRotas();
  if (enquadrar) ajustarEnquadramento();
}

function renderizarMarcadores() {
  marcadores.clearLayers();
  for (const tipo of Object.keys(campos)) {
    const letra = tipo === "origem" ? "A" : "B";
    if (tipo === "destino" && estado.origem.no === estado.destino.no) continue;
    const { no, nome } = estado[tipo];
    L.marker(latLng(no), {
      title: `${letra} · ${nome}`, alt: `${letra} · ${nome}`, draggable: true,
      icon: L.divIcon({ html: letra, className: `terminal-mapa ${tipo}`, iconSize: [31, 31], iconAnchor: [15, 15] }),
    }).on("dragend", (evento) => escolherNoNoMapa(evento.target.getLatLng(), tipo)).addTo(marcadores);
  }
}

function adicionarLinha(caminho, estilo) {
  L.polyline(caminho.map(latLng), { pane: "rotas", interactive: false, smoothFactor: 0, ...estilo }).addTo(linhas);
}

function mostrarPeso() {
  el("peso-valor").value = pesoPt.format(estado.peso);
  el("peso").style.setProperty("--progresso", `${100 * estado.peso / Number(el("peso").max)}%`);
}

function atualizarRotas() {
  clearTimeout(recalculo);
  mostrarPeso();
  renderizarMarcadores();
  linhas.clearLayers();

  const { origem, destino, peso, modelo } = estado;
  const curta = buscarRota(grafo, origem.no, destino.no, 0, "astar", modelo);
  if (!curta) {
    rotas = [];
    for (const id of ["dist-curta", "dist-ponderada", "dijkstra-nos", "dijkstra-custo", "astar-nos", "astar-custo"]) el(id).textContent = "—";
    el("comparacao-resumo").textContent = "";
    el("diferenca").textContent = "Nenhuma conexão a pé foi encontrada entre esses pontos.";
    return;
  }
  const ponderada = peso === 0 ? curta : buscarRota(grafo, origem.no, destino.no, peso, "astar", modelo);
  const dijkstra = buscarRota(grafo, origem.no, destino.no, peso, "dijkstra", modelo);
  rotas = [curta, ponderada];
  const mesmoCaminho = curta.caminho.length === ponderada.caminho.length
    && curta.caminho.every((no, i) => no === ponderada.caminho[i]);
  adicionarLinha(curta.caminho, { color: "#fff", weight: 9 });
  adicionarLinha(ponderada.caminho, { color: "#fff", weight: 9 });
  adicionarLinha(ponderada.caminho, { color: "#11845c", weight: 6 });
  adicionarLinha(curta.caminho, { color: "#2869ad", weight: mesmoCaminho ? 3 : 4.5, dashArray: "6 9" });

  el("dist-curta").textContent = distancia(curta.metros);
  el("dist-ponderada").textContent = distancia(ponderada.metros);
  if (origem.no === destino.no) {
    el("diferenca").textContent = "Origem e destino coincidem.";
  } else if (mesmoCaminho) {
    el("diferenca").textContent = "Os dois critérios retornaram o mesmo trajeto.";
  } else {
    const extras = Math.round(ponderada.metros - curta.metros);
    const reducao = curta.exposicao > 0 ? Math.round(100 * (1 - ponderada.exposicao / curta.exposicao)) : 0;
    const diferenca = extras > 0 ? `+${distancia(extras)}` : "Mesma distância";
    const nota = reducao > 0 ? `${digitos.format(reducao)}% menos exposição estimada` : "exposição estimada semelhante";
    el("diferenca").textContent = `${diferenca} · ${nota}`;
  }

  el("dijkstra-nos").textContent = digitos.format(dijkstra.expandidos);
  el("dijkstra-custo").textContent = umDecimal.format(dijkstra.custo);
  el("astar-nos").textContent = digitos.format(ponderada.expandidos);
  el("astar-custo").textContent = umDecimal.format(ponderada.custo);
  const economia = dijkstra.expandidos - ponderada.expandidos;
  const mesmoCusto = Math.abs(dijkstra.custo - ponderada.custo) <= Math.max(1e-7, dijkstra.custo * 1e-10);
  if (!mesmoCusto) {
    el("comparacao-resumo").textContent = "Os algoritmos retornaram custos diferentes para esta consulta.";
  } else if (economia > 0) {
    el("comparacao-resumo").textContent = `Neste percurso, A* explorou ${digitos.format(economia)} nós a menos e obteve o mesmo custo.`;
  } else {
    el("comparacao-resumo").textContent = "Os algoritmos obtiveram o mesmo custo neste percurso.";
  }
}

function ativarControles() {
  for (const [tipo, campo] of Object.entries(campos)) {
    ligarBusca(campo, el(`sugestoes-${tipo}`), locais, local => {
      sinalizarMarcacao(tipo === "origem" ? "destino" : "origem", false);
      guardarLocal(tipo, local, true);
    }, () => estado[tipo].nome, coordenadaBusca);
    el(`marcar-${tipo}`).addEventListener("click", () => {
      sinalizarMarcacao(tipo, true);
      el("mapa").focus({ preventScroll: true });
      if (window.innerWidth < 761) el("mapa").scrollIntoView({ block: "center" });
    });
  }
  el("inverter").addEventListener("click", () => {
    [estado.origem, estado.destino] = [estado.destino, estado.origem];
    for (const tipo of Object.keys(campos)) campos[tipo].value = estado[tipo].nome;
    atualizarRotas();
  });
  el("exemplo").addEventListener("click", () => restaurarExemplo(true));
  el("ver-trajeto").addEventListener("click", ajustarEnquadramento);
  el("ver-cidade").addEventListener("click", verMunicipio);
  el("peso").addEventListener("input", () => {
    estado.peso = Number(el("peso").value);
    mostrarPeso();
    clearTimeout(recalculo);
    recalculo = setTimeout(atualizarRotas, 100);
  });
  el("modo-mapa").addEventListener("change", evento => sinalizarMarcacao(evento.currentTarget.value, true));
  el("camada-mapa").addEventListener("change", aplicarCamada);
  el("contagens-grade").addEventListener("change", importarContagens);
  el("modelo-risco").addEventListener("change", mudarModelo);
  document.querySelector('a[href="#metodologia"]').addEventListener("click", () => { el("metodologia").open = true; });
  for (const id of ["origem", "destino", "marcar-origem", "marcar-destino", "inverter", "exemplo", "ver-trajeto", "ver-cidade", "peso", "modo-mapa", "camada-mapa"]) el(id).disabled = false;
}

try {
  const [grafoJson, catalogo] = await Promise.all([
    lerDados("grafo-municipal"), lerDados("locais-municipais"), lerDados("mapa-municipal").then(desenharMapa),
  ]);
  dados = grafoJson;
  locais = catalogo.map(local => ({ ...local, busca: normalizar(local.nome) }));
  grafo = criarGrafo(dados);
  indice = indexarNos(grafo.nos);
  restaurarExemplo(false);
  ativarControles();
  await carregarGrade();
} catch (erro) {
  console.error(erro);
  el("erro").textContent = "Falha ao carregar a malha municipal. Abra a página por um servidor HTTP e recarregue.";
  el("erro").hidden = false;
  el("diferenca").textContent = "Os dados de caminhada continuam indisponíveis.";
}
