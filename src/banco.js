// Banco de dados SQLite (módulo node:sqlite, embutido no Node 22.13 ou mais novo).
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { novoId } from './seguranca.js';
import { normalizar } from './validacao.js';

// Cada item é uma versão do esquema. Para mudar o banco, acrescente um item novo no fim;
// nunca altere os que já existem.
const MIGRACOES = [
  `
  CREATE TABLE encargos (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    nome_chave TEXT NOT NULL UNIQUE,
    peso REAL NOT NULL CHECK (peso > 0 AND peso <= 999),
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE docentes (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    siape TEXT NOT NULL UNIQUE,
    colegiado TEXT NOT NULL,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE atribuicoes (
    id TEXT PRIMARY KEY,
    docente_id TEXT NOT NULL REFERENCES docentes(id) ON DELETE CASCADE,
    encargo_id TEXT NOT NULL REFERENCES encargos(id) ON DELETE CASCADE,
    portaria TEXT NOT NULL,
    inicio TEXT NOT NULL,
    fim TEXT NOT NULL CHECK (fim >= inicio),
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE INDEX atribuicoes_docente ON atribuicoes(docente_id);
  CREATE INDEX atribuicoes_encargo ON atribuicoes(encargo_id);
  CREATE TABLE usuarios (
    id TEXT PRIMARY KEY,
    perfil TEXT NOT NULL CHECK (perfil IN ('admin', 'visitante')),
    nome TEXT NOT NULL,
    usuario TEXT NOT NULL UNIQUE,
    senha_hash TEXT NOT NULL,
    docente_id TEXT UNIQUE REFERENCES docentes(id) ON DELETE SET NULL,
    situacao TEXT NOT NULL DEFAULT 'ativo' CHECK (situacao IN ('ativo', 'bloqueado')),
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE acessos (
    id TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL,
    nome TEXT NOT NULL,
    usuario TEXT NOT NULL,
    entrada TEXT NOT NULL,
    saida TEXT,
    ultima_atividade TEXT NOT NULL
  );
  CREATE INDEX acessos_usuario ON acessos(usuario_id);
  CREATE INDEX acessos_entrada ON acessos(entrada);
  CREATE TABLE sessoes (
    token_hash TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    acesso_id TEXT,
    criada_em TEXT NOT NULL,
    expira_em TEXT NOT NULL
  );
  CREATE INDEX sessoes_usuario ON sessoes(usuario_id);
  `,
  // v2: conta com senha provisória precisa definir uma senha nova no primeiro login.
  `
  ALTER TABLE usuarios ADD COLUMN trocar_senha INTEGER NOT NULL DEFAULT 0;
  `
];

function migrar(db) {
  const versao = db.prepare('PRAGMA user_version').get().user_version;
  for (let indice = versao; indice < MIGRACOES.length; indice++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRACOES[indice]);
      db.exec(`PRAGMA user_version = ${indice + 1}`);
      db.exec('COMMIT');
    } catch (erro) {
      db.exec('ROLLBACK');
      throw erro;
    }
  }
}

export function abrirBanco(arquivo) {
  if (arquivo !== ':memory:') mkdirSync(dirname(arquivo), { recursive: true });
  const db = new DatabaseSync(arquivo);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrar(db);
  return criarRepositorio(db);
}

function criarRepositorio(db) {
  const preparadas = new Map();
  const sql = texto => {
    if (!preparadas.has(texto)) preparadas.set(texto, db.prepare(texto));
    return preparadas.get(texto);
  };
  const agora = () => new Date().toISOString();
  const alteradas = resultado => Number(resultado.changes);

  const COLUNAS_ATRIBUICAO = 'id, docente_id AS docenteId, encargo_id AS encargoId, portaria, inicio, fim';
  const COLUNAS_VISITANTE = 'id, nome, usuario, docente_id AS docenteId, situacao';

  return {
    db,
    fechar: () => db.close(),
    transacao(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const resultado = fn();
        db.exec('COMMIT');
        return resultado;
      } catch (erro) {
        db.exec('ROLLBACK');
        throw erro;
      }
    },
    backup(destino) {
      sql('VACUUM INTO ?').run(destino);
    },

    // Leitura
    encargos: () => sql('SELECT id, nome, peso FROM encargos ORDER BY nome').all(),
    docentes: () => sql('SELECT id, nome, siape, colegiado FROM docentes ORDER BY nome').all(),
    atribuicoes: () => sql(`SELECT ${COLUNAS_ATRIBUICAO} FROM atribuicoes ORDER BY inicio DESC`).all(),
    visitantes: () => sql(`SELECT ${COLUNAS_VISITANTE} FROM usuarios WHERE perfil = 'visitante' ORDER BY nome`).all(),
    acessos: () => sql('SELECT id, usuario_id AS visitanteId, nome, usuario, entrada, saida, ultima_atividade AS ultimaAtividade FROM acessos ORDER BY entrada DESC').all(),
    encargo: id => sql('SELECT id, nome, peso FROM encargos WHERE id = ?').get(id),
    docente: id => sql('SELECT id, nome, siape, colegiado FROM docentes WHERE id = ?').get(id),
    atribuicao: id => sql(`SELECT ${COLUNAS_ATRIBUICAO} FROM atribuicoes WHERE id = ?`).get(id),
    visitante: id => sql(`SELECT ${COLUNAS_VISITANTE} FROM usuarios WHERE id = ? AND perfil = 'visitante'`).get(id),
    encargoPorNome: nome => sql('SELECT id FROM encargos WHERE nome_chave = ?').get(normalizar(nome)),
    docentePorSiape: siape => sql('SELECT id FROM docentes WHERE siape = ?').get(siape),
    visitantePorDocente: docenteId => sql('SELECT id FROM usuarios WHERE docente_id = ?').get(docenteId),
    usuarioPorLogin: usuario => sql('SELECT id, perfil, nome, usuario, senha_hash AS senhaHash, docente_id AS docenteId, situacao, trocar_senha AS trocarSenha FROM usuarios WHERE usuario = ?').get(usuario),
    usuarioPorId: id => sql('SELECT id, perfil, nome, usuario, senha_hash AS senhaHash, docente_id AS docenteId, situacao, trocar_senha AS trocarSenha FROM usuarios WHERE id = ?').get(id),
    existeAdmin: () => Boolean(sql("SELECT 1 FROM usuarios WHERE perfil = 'admin' LIMIT 1").get()),
    administradores: () => sql("SELECT id, nome, usuario FROM usuarios WHERE perfil = 'admin' ORDER BY nome").all(),
    conflitoAtribuicao: ({ docenteId, encargoId, inicio, fim }, ignorarId) => sql(
      'SELECT inicio, fim FROM atribuicoes WHERE docente_id = ? AND encargo_id = ? AND id <> ? AND inicio <= ? AND fim >= ? ORDER BY inicio LIMIT 1'
    ).get(docenteId, encargoId, ignorarId ?? '', fim, inicio),
    contagens: () => sql(`SELECT
      (SELECT COUNT(*) FROM encargos) AS encargos,
      (SELECT COUNT(*) FROM docentes) AS docentes,
      (SELECT COUNT(*) FROM atribuicoes) AS atribuicoes`).get(),

    // Encargos
    inserirEncargo({ nome, peso }) {
      const id = novoId();
      const t = agora();
      sql('INSERT INTO encargos (id, nome, nome_chave, peso, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)').run(id, nome, normalizar(nome), peso, t, t);
      return id;
    },
    atualizarEncargo: (id, { nome, peso }) => alteradas(sql('UPDATE encargos SET nome = ?, nome_chave = ?, peso = ?, atualizado_em = ? WHERE id = ?').run(nome, normalizar(nome), peso, agora(), id)),
    excluirEncargo: id => alteradas(sql('DELETE FROM encargos WHERE id = ?').run(id)),

    // Docentes
    inserirDocente({ nome, siape, colegiado }) {
      const id = novoId();
      const t = agora();
      sql('INSERT INTO docentes (id, nome, siape, colegiado, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)').run(id, nome, siape, colegiado, t, t);
      return id;
    },
    atualizarDocente: (id, { nome, siape, colegiado }) => alteradas(sql('UPDATE docentes SET nome = ?, siape = ?, colegiado = ?, atualizado_em = ? WHERE id = ?').run(nome, siape, colegiado, agora(), id)),
    excluirDocente: id => alteradas(sql('DELETE FROM docentes WHERE id = ?').run(id)),

    // Atribuições
    inserirAtribuicao({ docenteId, encargoId, portaria, inicio, fim }) {
      const id = novoId();
      const t = agora();
      sql('INSERT INTO atribuicoes (id, docente_id, encargo_id, portaria, inicio, fim, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, docenteId, encargoId, portaria, inicio, fim, t, t);
      return id;
    },
    atualizarAtribuicao: (id, { docenteId, encargoId, portaria, inicio, fim }) => alteradas(sql(
      'UPDATE atribuicoes SET docente_id = ?, encargo_id = ?, portaria = ?, inicio = ?, fim = ?, atualizado_em = ? WHERE id = ?'
    ).run(docenteId, encargoId, portaria, inicio, fim, agora(), id)),
    excluirAtribuicao: id => alteradas(sql('DELETE FROM atribuicoes WHERE id = ?').run(id)),

    // Usuários
    inserirUsuario({ perfil, nome, usuario, senhaHash, docenteId = null, situacao = 'ativo', trocarSenha = false }) {
      const id = novoId();
      const t = agora();
      sql('INSERT INTO usuarios (id, perfil, nome, usuario, senha_hash, docente_id, situacao, trocar_senha, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, perfil, nome, usuario, senhaHash, docenteId, situacao, trocarSenha ? 1 : 0, t, t);
      return id;
    },
    atualizarConta: (id, { nome, usuario, senhaHash }) => alteradas(sql('UPDATE usuarios SET nome = ?, usuario = ?, senha_hash = COALESCE(?, senha_hash), trocar_senha = CASE WHEN ? IS NULL THEN trocar_senha ELSE 0 END, atualizado_em = ? WHERE id = ?')
      .run(nome, usuario, senhaHash, senhaHash, agora(), id)),
    excluirOutrasSessoes: (usuarioId, tokenHash) => sql('DELETE FROM sessoes WHERE usuario_id = ? AND token_hash <> ?').run(usuarioId, tokenHash),
    atualizarVisitante(id, { nome, usuario, docenteId, situacao, senhaHash }) {
      const t = agora();
      if (senhaHash) {
        return alteradas(sql("UPDATE usuarios SET nome = ?, usuario = ?, docente_id = ?, situacao = ?, senha_hash = ?, atualizado_em = ? WHERE id = ? AND perfil = 'visitante'")
          .run(nome, usuario, docenteId, situacao, senhaHash, t, id));
      }
      return alteradas(sql("UPDATE usuarios SET nome = ?, usuario = ?, docente_id = ?, situacao = ?, atualizado_em = ? WHERE id = ? AND perfil = 'visitante'")
        .run(nome, usuario, docenteId, situacao, t, id));
    },
    excluirVisitante: id => alteradas(sql("DELETE FROM usuarios WHERE id = ? AND perfil = 'visitante'").run(id)),
    trocarSenha: (id, senhaHash, exigirTroca = false) => alteradas(sql('UPDATE usuarios SET senha_hash = ?, trocar_senha = ?, atualizado_em = ? WHERE id = ?').run(senhaHash, exigirTroca ? 1 : 0, agora(), id)),

    // Acessos
    registrarEntrada(usuario) {
      const id = novoId();
      const t = agora();
      sql('INSERT INTO acessos (id, usuario_id, nome, usuario, entrada, saida, ultima_atividade) VALUES (?, ?, ?, ?, ?, NULL, ?)').run(id, usuario.id, usuario.nome, usuario.usuario, t, t);
      return id;
    },
    registrarAtividade: acessoId => sql('UPDATE acessos SET ultima_atividade = ? WHERE id = ? AND saida IS NULL').run(agora(), acessoId),
    registrarSaida(acessoId) {
      const t = agora();
      sql('UPDATE acessos SET saida = ?, ultima_atividade = ? WHERE id = ? AND saida IS NULL').run(t, t, acessoId);
    },

    // Sessões
    criarSessao: (tokenHash, usuarioId, acessoId, expiraEm) => sql('INSERT INTO sessoes (token_hash, usuario_id, acesso_id, criada_em, expira_em) VALUES (?, ?, ?, ?, ?)').run(tokenHash, usuarioId, acessoId, agora(), expiraEm),
    sessao: (tokenHash, momento) => sql(`SELECT s.token_hash AS tokenHash, s.acesso_id AS acessoId, s.expira_em AS expiraEm,
        u.id, u.perfil, u.nome, u.usuario, u.docente_id AS docenteId, u.situacao, u.trocar_senha AS trocarSenha
      FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.token_hash = ? AND s.expira_em > ?`).get(tokenHash, momento),
    renovarSessao: (tokenHash, expiraEm) => sql('UPDATE sessoes SET expira_em = ? WHERE token_hash = ?').run(expiraEm, tokenHash),
    excluirSessao: tokenHash => sql('DELETE FROM sessoes WHERE token_hash = ?').run(tokenHash),
    excluirSessoesDoUsuario: usuarioId => sql('DELETE FROM sessoes WHERE usuario_id = ?').run(usuarioId),
    limparSessoesExpiradas: () => alteradas(sql('DELETE FROM sessoes WHERE expira_em <= ?').run(agora()))
  };
}
