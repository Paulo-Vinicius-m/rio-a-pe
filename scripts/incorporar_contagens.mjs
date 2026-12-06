// Incorpora ao site somente as contagens agregadas que intersectam o grafo.
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { lerContagens } from "../docs/grade.mjs";

const [csv, grade = "docs/data/grade-200m.json", grafo = "docs/data/grafo.json"] = process.argv.slice(2);

if (!csv) {
  console.error("Uso: node scripts/incorporar_contagens.mjs CONTAGENS.csv [GRADE.json] [GRAFO.json]");
  process.exitCode = 1;
} else {
  const destino = resolve(grade);
  const temporario = `${destino}.${randomUUID()}.tmp`;
  try {
    const [texto, gradeJson, grafoJson] = await Promise.all([
      readFile(csv, "utf8"), readFile(destino, "utf8"), readFile(grafo, "utf8"),
    ]);
    const gradeDados = JSON.parse(gradeJson);
    const { periodo } = JSON.parse(grafoJson);
    const codigos = new Set(gradeDados.celulas.features.map(({ properties }) => properties.celula));
    const contagens = lerContagens(texto, codigos, periodo);
    gradeDados.historico = { periodo, contagens: Object.fromEntries(contagens) };
    await writeFile(temporario, `${JSON.stringify(gradeDados)}\n`, { flag: "wx" });
    await rename(temporario, destino);
    console.log(`${contagens.size} de ${codigos.size} quadrículas com contagens de ${periodo} incorporadas.`);
  } catch (erro) {
    console.error(erro.message);
    process.exitCode = 1;
  } finally {
    await rm(temporario, { force: true });
  }
}
