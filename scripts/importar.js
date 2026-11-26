// Importa os cadastros salvos no navegador pela versão anterior (sem servidor).
//   npm run importar -- caminho/para/dados.json
// Importa encargos, docentes e atribuições. Contas de visitante e acessos não são
// importados: as senhas antigas não são compatíveis e precisam ser criadas de novo.
// A importação é tudo ou nada: se algum registro tiver problema, nada é gravado.
import { readFileSync } from 'node:fs';
import { abrirBanco } from '../src/banco.js';
import { lerConfig } from '../src/config.js';
import { dataValida, normalizar, validarAtribuicao, validarDocente, validarEncargo } from '../src/validacao.js';

const arquivo = process.argv[2];
if (!arquivo) {
  console.log('Uso: npm run importar -- caminho/para/dados.json');
  process.exit(1);
}

let origem;
try {
  origem = JSON.parse(readFileSync(arquivo, 'utf8'));
} catch (erro) {
  console.log(`Não foi possível ler ${arquivo}: ${erro.message}`);
  process.exit(1);
}
const lista = valor => (Array.isArray(valor) ? valor : []);
const problemas = [];

// Versões antigas guardavam portaria e vigência no encargo, e às vezes repetiam o encargo.
const legado = new Map(lista(origem.encargos).map(encargo => [encargo.id, encargo]));
const canonico = new Map();
const apelido = new Map();
const encargos = [];
for (const bruto of lista(origem.encargos)) {
  try {
    const encargo = validarEncargo(bruto);
    const chave = normalizar(encargo.nome);
    const primeiro = canonico.get(chave);
    if (primeiro) {
      if (primeiro.peso !== encargo.peso) throw new Error(`já existe outro "${encargo.nome}" com peso diferente (${primeiro.peso}); use nomes diferentes ou o mesmo peso`);
      apelido.set(bruto.id, primeiro.id);
      continue;
    }
    canonico.set(chave, { id: bruto.id, peso: encargo.peso });
    encargos.push({ idAntigo: bruto.id, ...encargo });
  } catch (erro) {
    problemas.push(`Encargo "${bruto?.nome ?? '?'}": ${erro.message}`);
  }
}

const docentes = [];
const siapes = new Set();
for (const bruto of lista(origem.docentes)) {
  try {
    const docente = validarDocente(bruto);
    if (siapes.has(docente.siape)) throw new Error(`SIAPE ${docente.siape} repetido`);
    siapes.add(docente.siape);
    docentes.push({ idAntigo: bruto.id, ...docente });
  } catch (erro) {
    problemas.push(`Docente "${bruto?.nome ?? '?'}": ${erro.message}`);
  }
}

const atribuicoes = [];
for (const bruto of lista(origem.atribuicoes)) {
  const antigo = legado.get(bruto.encargoId) ?? {};
  const candidata = {
    docenteId: bruto.docenteId,
    encargoId: apelido.get(bruto.encargoId) ?? bruto.encargoId,
    portaria: bruto.portaria ?? antigo.portaria,
    inicio: dataValida(bruto.inicio) ? bruto.inicio : antigo.inicio,
    fim: dataValida(bruto.fim) ? bruto.fim : antigo.fim
  };
  try {
    atribuicoes.push(validarAtribuicao(candidata));
  } catch (erro) {
    problemas.push(`Atribuição ${bruto?.id ?? '?'}: ${erro.message}`);
  }
}

if (problemas.length) {
  console.log('Nada foi importado. Corrija estes registros na versão antiga e exporte de novo:');
  for (const problema of problemas) console.log(`  - ${problema}`);
  process.exit(1);
}

const repo = abrirBanco(lerConfig().arquivoBanco);
const contagens = repo.contagens();
if (contagens.encargos || contagens.docentes || contagens.atribuicoes) {
  console.log('O banco já tem cadastros. A importação só é feita num banco vazio, para não duplicar registros.');
  repo.fechar();
  process.exit(1);
}

try {
  const resumo = repo.transacao(() => {
    const novoEncargo = new Map(encargos.map(encargo => [encargo.idAntigo, repo.inserirEncargo(encargo)]));
    const novoDocente = new Map(docentes.map(docente => [docente.idAntigo, repo.inserirDocente(docente)]));
    let gravadas = 0;
    const vistas = new Set();
    for (const atribuicao of atribuicoes) {
      const docenteId = novoDocente.get(atribuicao.docenteId);
      const encargoId = novoEncargo.get(atribuicao.encargoId);
      if (!docenteId || !encargoId) throw new Error(`Atribuição aponta para docente ou encargo inexistente (portaria ${atribuicao.portaria})`);
      const chave = [docenteId, encargoId, atribuicao.inicio, atribuicao.fim].join('|');
      if (vistas.has(chave)) continue;
      vistas.add(chave);
      const conflito = repo.conflitoAtribuicao({ ...atribuicao, docenteId, encargoId });
      if (conflito) throw new Error(`Atribuições com períodos sobrepostos (portaria ${atribuicao.portaria})`);
      repo.inserirAtribuicao({ ...atribuicao, docenteId, encargoId });
      gravadas += 1;
    }
    return { encargos: novoEncargo.size, docentes: novoDocente.size, atribuicoes: gravadas };
  });
  console.log(`Importados: ${resumo.encargos} encargos, ${resumo.docentes} docentes e ${resumo.atribuicoes} atribuições.`);
  console.log('Crie de novo as contas de visitante pela tela Visitantes.');
} catch (erro) {
  console.log(`Nada foi importado: ${erro.message}`);
  process.exitCode = 1;
} finally {
  repo.fechar();
}
