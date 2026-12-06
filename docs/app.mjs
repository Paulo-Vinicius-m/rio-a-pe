import { buscarRota, criarGrafo } from "./rotas.mjs";
import { arestasComGrade, lerContagens, lerContagensPublicadas } from "./grade.mjs";

const L = window.L;
const el = (id) => document.getElementById(id);
const formatador = new Intl.NumberFormat("pt-BR");
const formatoCusto = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const formatoKm = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatoPeso = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 });

const seletores = { origem: el("origem"), destino: el("destino") };
const estado = {
  origem: null,
  destino: null,
  personalizadas: { origem: null, destino: null },
  peso: 2,
};
const exemplo = { origem: "Praça São Salvador", destino: "Entorno do Morro da Viúva", peso: 2 };
let mapa;
let grafo;
let grafoCisp;
let grafoGrade;
let dados;
let marcadores;
let linhas;
let areas;
let grade;
let camadaGrade;
let contagens = new Map();
let fonteGrade = "";
const coresGrade = ["#f3d991", "#edb65f", "#dc8c3b", "#cf6743", "#af403d", "#8c2533", "#681625"];

async function lerDados(caminho) {
  const resposta = await fetch(caminho);
  if (!resposta.ok) throw new Error(`Falha ao ler ${caminho}: HTTP ${resposta.status}.`);
  return resposta.json();
}

function distancia(metros) {
  return metros < 1000 ? `${formatador.format(Math.round(metros))} m` : `${formatoKm.format(metros / 1000)} km`;
}

function latLng(no) {
  const [lat, lng] = grafo.nos[no];
  return [lat, lng];
}

function desenharCamada(geojson, classe, pane, estilo) {
  return L.geoJSON(geojson, {
    filter: (feicao) => feicao.properties.classe === classe,
    style: estilo,
    pane,
    interactive: false,
  }).addTo(mapa);
}

function desenharMapa(geojson) {
  const [oeste, sul, leste, norte] = dados.limites;
  const cobertura = L.latLngBounds([sul, oeste], [norte, leste]);
  mapa = L.map("mapa", {
    preferCanvas: true,
    zoomControl: false,
    zoomSnap: 0.25,
    minZoom: 13,
    maxZoom: 18,
    maxBounds: cobertura.pad(0.28),
    maxBoundsViscosity: 0.85,
    scrollWheelZoom: false,
  });
  mapa.fitBounds(cobertura);
  mapa.attributionControl.setPrefix(false);
  mapa.attributionControl.addAttribution('<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>');
  L.control.zoom({
    position: "topright",
    zoomInTitle: "Aproximar",
    zoomOutTitle: "Afastar",
  }).addTo(mapa);

  const camadas = { agua: 350, parque: 355, edificio: 360, ruasBorda: 365, ruas: 370, cisp: 390, grade: 395, rotulos: 410, rotas: 420 };
  for (const [nome, ordem] of Object.entries(camadas)) {
    const camada = mapa.createPane(nome);
    camada.style.zIndex = ordem;
    camada.style.pointerEvents = nome === "grade" ? "auto" : "none";
  }
  desenharCamada(geojson, "agua", "agua", { stroke: false, fillColor: "#c6e3ea", fillOpacity: 1 });
  desenharCamada(geojson, "parque", "parque", { stroke: false, fillColor: "#c4dfbd", fillOpacity: 0.86 });
  desenharCamada(geojson, "edificio", "edificio", { stroke: false, fillColor: "#cdd5c9", fillOpacity: 0.63 });
  desenharCamada(geojson, "rua", "ruasBorda", { color: "#d4dacf", weight: 3.9, opacity: 1 });
  desenharCamada(geojson, "avenida", "ruasBorda", { color: "#cbd4c8", weight: 5.6, opacity: 1 });
  desenharCamada(geojson, "rua", "ruas", { color: "#fafbf7", weight: 2.9, opacity: .98 });
  desenharCamada(geojson, "avenida", "ruas", { color: "#fffdf2", weight: 4.2, opacity: .99 });
  desenharCamada(geojson, "caminho", "ruas", { color: "#f8f8ee", weight: 1.3, opacity: .9 });

  areas = L.geoJSON(geojson, {
    filter: (feicao) => feicao.properties.classe === "cisp",
    style: (feicao) => {
      const cor = feicao.properties.cisp === 9 ? "#956027" : "#1e7255";
      return { color: cor, fillColor: cor, weight: 1.5, dashArray: "5 4", fillOpacity: .15 };
    },
    pane: "cisp",
    interactive: false,
  });

  const rotulos = [
    ["LARANJEIRAS", -22.93432, -43.18730],
    ["FLAMENGO", -22.93288, -43.17621],
    ["BOTAFOGO", -22.95120, -43.18750],
    ["PARQUE DO FLAMENGO", -22.93780, -43.17091],
    ["ENSEADA DE BOTAFOGO", -22.94330, -43.16825, "agua"],
    ["PRAIA DE BOTAFOGO", -22.94789, -43.17810],
  ];
  for (const [texto, lat, lon, classe = ""] of rotulos) {
    L.marker([lat, lon], {
      pane: "rotulos",
      interactive: false,
      keyboard: false,
      icon: L.divIcon({
        className: `rotulo-mapa ${classe}`,
        html: texto,
        iconSize: [160, 16],
        iconAnchor: [80, 8],
      }),
    }).addTo(mapa);
  }

  marcadores = L.layerGroup().addTo(mapa);
  linhas = L.layerGroup().addTo(mapa);
  mapa.on("click", escolherNoNoMapa);

  const redimensionar = new ResizeObserver(() => mapa.invalidateSize({ pan: false }));
  redimensionar.observe(el("mapa"));
}

function carregarOpcoes() {
  for (const seletor of Object.values(seletores)) {
    for (const local of dados.locais) {
      seletor.add(new Option(local.nome, String(local.no)));
    }
  }
}

function aplicarCamada() {
  const camada = el("camada-mapa").value;
  for (const [tipo, sobreposicao] of [["cisp", areas], ["grade", camadaGrade]]) {
    if (!sobreposicao) continue;
    if (camada === tipo) sobreposicao.addTo(mapa);
    else sobreposicao.remove();
  }
  el("legenda-cisp").hidden = camada !== "cisp";
  el("legenda-grade").hidden = camada !== "grade";
  el("legenda-grade-vazia").hidden = contagens.size > 0;
  el("legenda-grade-contagens").hidden = contagens.size === 0;
}

function pintarGrade() {
  const maiorContagem = Math.max(1, ...contagens.values());
  camadaGrade.setStyle(({ properties }) => {
    const codigo = properties.celula;
    if (!contagens.has(codigo)) {
      return { color: "#526761", weight: 1, opacity: .6, dashArray: "3 4", fillOpacity: 0 };
    }
    const indice = Math.round(Math.sqrt(contagens.get(codigo) / maiorContagem) * (coresGrade.length - 1));
    return { color: "#783c32", weight: .85, opacity: .55, dashArray: null, fillColor: coresGrade[indice], fillOpacity: .55 };
  });
}

function mudarModelo() {
  const fino = el("modelo-risco").value === "grade" && grafoGrade;
  grafo = fino ? grafoGrade : grafoCisp;
  el("resolucao-ativa").textContent = fino ? "Grade de 200 m" : "Por delegacia";
  el("fonte-modelo").textContent = fino ? fonteGrade : "ISP-RJ · Registros de 2025";
  el("camada-mapa").value = fino ? "grade" : "cisp";
  aplicarCamada();
  ajustarEnquadramento(atualizarRotas());
}

function ativarContagens(novasContagens, fonte) {
  const novasArestas = arestasComGrade(dados, grade, novasContagens);
  grafoGrade = criarGrafo({ nos: dados.nos, arestas: novasArestas });
  contagens = novasContagens;
  fonteGrade = fonte;
  pintarGrade();

  const mensagem = el("situacao-grade");
  const total = grade.celulas.features.length;
  mensagem.dataset.erro = "false";
  mensagem.textContent =
    `${formatador.format(contagens.size)} de ${formatador.format(total)} quadrículas com contagem. Trechos sem contagem usam o histórico por delegacia.`;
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
    const codigos = new Set(grade.celulas.features.map((item) => item.properties.celula));
    const novasContagens = lerContagens(await arquivo.text(), codigos, dados.periodo);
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
    grade = await lerDados("./data/grade-200m.json");
    camadaGrade = L.geoJSON(grade.celulas, {
      pane: "grade",
      onEachFeature: (feicao, camada) => {
        camada.bindTooltip(() => {
          const codigo = feicao.properties.celula;
          const total = contagens.get(codigo);
          const rotulo = document.createElement("span");
          rotulo.textContent = contagens.has(codigo)
            ? `Célula ${codigo} · ${formatador.format(total)} ${total === 1 ? "registro" : "registros"}`
            : `Célula ${codigo} · sem contagem`;
          return rotulo;
        }, { sticky: true, direction: "top" });
      },
    });
    pintarGrade();
    el("camada-mapa").querySelector('[value="grade"]').disabled = false;
    el("contagens-grade").disabled = false;
  } catch (erro) {
    console.error(erro);
    mensagem.dataset.erro = "true";
    mensagem.textContent = "Falha ao carregar a grade oficial de 200 m. Recarregue para tentar novamente.";
    return;
  }

  mensagem.textContent = "Aguardando o CSV de contagens do ISP Microdados.";
  if (grade.historico) {
    try {
      const contagensPublicadas = lerContagensPublicadas(grade, dados.periodo);
      ativarContagens(contagensPublicadas, `ISP-RJ · Contagens por quadrícula de ${dados.periodo}`);
      el("instrucao-grade").textContent =
        `As contagens do ISP de ${dados.periodo} já estão no mapa. Você pode testar outro CSV com as colunas celula e contagem no navegador.`;
    } catch (erro) {
      console.error(erro);
      mensagem.dataset.erro = "true";
      mensagem.textContent = "As contagens publicadas são incompatíveis com esta grade. Você pode importar um CSV.";
    }
  }
}

function sincronizarSeletor(tipo) {
  const seletor = seletores[tipo];
  const anterior = seletor.querySelector("[data-personalizado]");
  anterior?.remove();
  if (estado.personalizadas[tipo] !== null) {
    const personalizado = new Option("Ponto escolhido no mapa", String(estado[tipo]));
    personalizado.dataset.personalizado = "";
    seletor.add(personalizado);
  }
  seletor.value = String(estado[tipo]);
}

function noMaisProximo(ponto) {
  let no = null;
  let distanciaMinima = Infinity;
  for (let indice = 0; indice < grafo.nos.length; indice += 1) {
    const distanciaAtual = mapa.distance(ponto, latLng(indice));
    if (distanciaAtual < distanciaMinima) {
      no = indice;
      distanciaMinima = distanciaAtual;
    }
  }
  return { no, distancia: distanciaMinima };
}

function escolherNoNoMapa(evento) {
  const proximo = noMaisProximo(evento.latlng);
  const aviso = el("aviso-mapa");
  if (proximo.distancia > 90) {
    aviso.textContent = "Escolha um ponto a até 90 m da rede de caminhada.";
    aviso.hidden = false;
    return;
  }
  aviso.hidden = true;
  const tipo = el("modo-mapa").value;
  estado[tipo] = proximo.no;
  estado.personalizadas[tipo] = dados.locais.some((local) => local.no === proximo.no) ? null : proximo.no;
  sincronizarSeletor(tipo);
  el("modo-mapa").value = tipo === "origem" ? "destino" : "origem";
  atualizarRotas();
}

function ajustarEnquadramento(rotas) {
  const pontos = L.latLngBounds([latLng(estado.origem), latLng(estado.destino)]);
  if (el("mapa").clientWidth < 550) {
    for (const rota of rotas) {
      for (const no of rota.caminho) pontos.extend(latLng(no));
    }
    mapa.fitBounds(pontos, {
      paddingTopLeft: [27, 59], paddingBottomRight: [27, 47], maxZoom: 15.75, animate: false,
    });
    return;
  }
  mapa.fitBounds(pontos.pad(0.16), { padding: [54, 54], maxZoom: 15.75, animate: false });
}

function restaurarExemplo() {
  estado.peso = exemplo.peso;
  for (const tipo of Object.keys(seletores)) {
    estado[tipo] = dados.locais.find((local) => local.nome === exemplo[tipo]).no;
    estado.personalizadas[tipo] = null;
    sincronizarSeletor(tipo);
  }
  el("peso").value = estado.peso;
  el("aviso-mapa").hidden = true;
  el("modo-mapa").value = "origem";
  ajustarEnquadramento(atualizarRotas());
}

function renderizarMarcadores() {
  marcadores.clearLayers();
  for (const tipo of Object.keys(seletores)) {
    const letra = tipo === "origem" ? "A" : "B";
    if (tipo === "destino" && estado.origem === estado.destino) continue;
    const rotulo = seletores[tipo].selectedOptions[0]?.textContent ?? "Ponto escolhido";
    L.marker(latLng(estado[tipo]), {
      title: `${letra} · ${rotulo}`,
      alt: `${letra} · ${rotulo}`,
      icon: L.divIcon({
        html: letra,
        className: `terminal-mapa ${tipo}`,
        iconSize: [31, 31],
        iconAnchor: [15, 15],
      }),
    }).addTo(marcadores);
  }
}

function adicionarLinha(caminho, estilo) {
  L.polyline(caminho.map(latLng), {
    pane: "rotas",
    interactive: false,
    smoothFactor: 0,
    ...estilo,
  }).addTo(linhas);
}

function atualizarRotas() {
  el("peso-valor").value = formatoPeso.format(estado.peso);
  el("peso").style.setProperty("--progresso", `${100 * estado.peso / Number(el("peso").max)}%`);
  renderizarMarcadores();
  linhas.clearLayers();

  const curta = buscarRota(grafo, estado.origem, estado.destino, 0);
  const ponderada = buscarRota(grafo, estado.origem, estado.destino, estado.peso);
  const dijkstra = buscarRota(grafo, estado.origem, estado.destino, estado.peso, "dijkstra");
  if (!curta || !ponderada || !dijkstra) {
    for (const id of ["dist-curta", "dist-ponderada", "dijkstra-nos", "dijkstra-custo", "astar-nos", "astar-custo"]) {
      el(id).textContent = "—";
    }
    el("comparacao-resumo").textContent = "";
    el("diferenca").textContent = "Nenhum percurso encontrado entre os pontos.";
    return [];
  }

  const mesmoCaminho = curta.caminho.length === ponderada.caminho.length
    && curta.caminho.every((no, i) => no === ponderada.caminho[i]);
  adicionarLinha(curta.caminho, { color: "#fff", weight: 9 });
  adicionarLinha(ponderada.caminho, { color: "#fff", weight: 9 });
  adicionarLinha(ponderada.caminho, { color: "#11845c", weight: 6 });
  adicionarLinha(curta.caminho, { color: "#2869ad", weight: mesmoCaminho ? 3 : 4.5, dashArray: "6 9" });

  el("dist-curta").textContent = distancia(curta.metros);
  el("dist-ponderada").textContent = distancia(ponderada.metros);
  const metrosExtras = Math.round(ponderada.metros - curta.metros);
  const reducao = curta.exposicao > 0 ? (1 - ponderada.exposicao / curta.exposicao) * 100 : 0;
  if (estado.origem === estado.destino) {
    el("diferenca").textContent = "Origem e destino coincidem.";
  } else if (mesmoCaminho) {
    el("diferenca").textContent = "Os dois critérios retornaram o mesmo trajeto.";
  } else {
    const diferenca = metrosExtras > 0 ? `+${distancia(metrosExtras)}` : "Mesma distância";
    const queda = Math.round(reducao);
    const nota = queda > 0 ? `${formatador.format(queda)}% menos exposição estimada` : "exposição estimada semelhante";
    el("diferenca").textContent = `${diferenca} · ${nota}`;
  }

  el("dijkstra-nos").textContent = formatador.format(dijkstra.expandidos);
  el("dijkstra-custo").textContent = formatoCusto.format(dijkstra.custo);
  el("astar-nos").textContent = formatador.format(ponderada.expandidos);
  el("astar-custo").textContent = formatoCusto.format(ponderada.custo);
  const economia = dijkstra.expandidos - ponderada.expandidos;
  const mesmoCusto = Math.abs(dijkstra.custo - ponderada.custo) <= 1e-7;
  if (!mesmoCusto) {
    el("comparacao-resumo").textContent = "Os algoritmos retornaram custos diferentes para esta consulta.";
  } else if (economia > 0) {
    el("comparacao-resumo").textContent = `Neste percurso, A* explorou ${formatador.format(economia)} nós a menos e obteve o mesmo custo.`;
  } else {
    el("comparacao-resumo").textContent = "Os algoritmos obtiveram o mesmo custo neste percurso.";
  }
  return [curta, ponderada];
}

function ativarControles() {
  for (const tipo of Object.keys(seletores)) {
    seletores[tipo].addEventListener("change", () => {
      estado[tipo] = Number(seletores[tipo].value);
      estado.personalizadas[tipo] = seletores[tipo].selectedOptions[0].hasAttribute("data-personalizado") ? estado[tipo] : null;
      el("aviso-mapa").hidden = true;
      ajustarEnquadramento(atualizarRotas());
    });
  }
  el("inverter").addEventListener("click", () => {
    [estado.origem, estado.destino] = [estado.destino, estado.origem];
    [estado.personalizadas.origem, estado.personalizadas.destino] = [
      estado.personalizadas.destino, estado.personalizadas.origem,
    ];
    sincronizarSeletor("origem");
    sincronizarSeletor("destino");
    atualizarRotas();
  });
  el("exemplo").addEventListener("click", restaurarExemplo);
  el("peso").addEventListener("input", () => {
    estado.peso = Number(el("peso").value);
    atualizarRotas();
  });
  el("camada-mapa").addEventListener("change", aplicarCamada);
  el("contagens-grade").addEventListener("change", importarContagens);
  el("modelo-risco").addEventListener("change", mudarModelo);
  document.querySelector('a[href="#metodologia"]').addEventListener("click", () => {
    el("metodologia").open = true;
  });
  for (const id of ["origem", "destino", "inverter", "exemplo", "peso", "modo-mapa", "camada-mapa"]) {
    el(id).disabled = false;
  }
}

try {
  const [grafoJson, geojson] = await Promise.all([lerDados("./data/grafo.json"), lerDados("./data/mapa.geojson")]);
  dados = grafoJson;
  grafoCisp = criarGrafo(dados);
  grafo = grafoCisp;
  for (const area of dados.indicadores) {
    const linha = document.createElement("li");
    linha.dataset.cisp = area.cisp;
    linha.textContent = `CISP ${area.cisp} · ${area.nome}`;
    el("legenda-cisp").append(linha);
  }
  desenharMapa(geojson);
  carregarOpcoes();
  restaurarExemplo();
  ativarControles();
  await carregarGrade();
} catch (erro) {
  console.error(erro);
  el("erro").textContent = "Falha ao carregar o mapa. Abra a página por um servidor HTTP e recarregue para tentar novamente.";
  el("erro").hidden = false;
  el("diferenca").textContent = "O cálculo depende da malha de caminhada.";
}
