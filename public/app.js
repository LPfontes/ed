'use strict';

/*
 * ED · Encargos Docentes — interface.
 * Os dados ficam no servidor: esta página conversa com a API (pasta api/) e
 * mantém em memória apenas uma cópia para desenhar as telas.
 */
const FIELDS = {
  encargos: ['nome', 'peso'],
  docentes: ['nome', 'siape', 'colegiado'],
  atribuicoes: ['docenteId', 'encargoId', 'portaria', 'inicio', 'fim'],
  visitantes: ['docenteId', 'nome', 'usuario', 'senha', 'situacao']
};
const TYPES = Object.keys(FIELDS);
const TABLES = [...TYPES, 'acessos'];
const READONLY = new Set(['acessos', 'minhas']);
const ALL_VIEWS = ['cadastro', 'painel', 'visitantes'];
const VIEWS_BY_ROLE = { admin: ['cadastro', 'painel', 'visitantes'], visitante: ['painel'] };
const LABELS = {
  encargos: { novo: 'Novo encargo', editar: 'Editar encargo', vazio: 'Nenhum encargo cadastrado' },
  docentes: { novo: 'Novo docente', editar: 'Editar docente', vazio: 'Nenhum docente cadastrado' },
  atribuicoes: { novo: 'Nova atribuição', editar: 'Editar atribuição', vazio: 'Nenhuma atribuição cadastrada' },
  visitantes: { novo: 'Novo visitante', editar: 'Editar visitante', vazio: 'Nenhum visitante cadastrado' },
  acessos: { vazio: 'Nenhum acesso registrado' }
};
const STATUS_LABEL = { vigente: 'Vigente', programado: 'Programado', encerrado: 'Encerrado' };
const STATUS_ORDER = { vigente: 0, programado: 1, encerrado: 2 };
const byId = id => document.getElementById(id);
const normalized = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR').trim();
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const byName = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR');
const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => isoOf(new Date());
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const statusOf = item => item.inicio > today() ? 'programado' : item.fim < today() ? 'encerrado' : 'vigente';
const dateLabel = value => validDate(value) ? value.slice(8, 10) + '/' + value.slice(5, 7) + '/' + value.slice(0, 4) : '—';
const parseDate = value => {
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!parts) return '';
  const iso = `${parts[3]}-${parts[2]}-${parts[1]}`;
  return validDate(iso) ? iso : '';
};
const maskDate = value => {
  const digits = value.replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('/');
};
const validSiape = value => /^\d{7}$/.test(value);
const maskSiape = value => value.replace(/\D/g, '').slice(0, 7);
const validUsuario = value => typeof value === 'string' && /^[a-z0-9._-]{3,30}$/.test(value);
const maskUsuario = value => normalized(value).replace(/[^a-z0-9._-]/g, '').slice(0, 30);
const validPeso = value => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 999;
const parsePeso = value => {
  const text = String(value ?? '').trim().replace(',', '.');
  return /^\d{1,3}(\.\d{1,2})?$/.test(text) ? Number(text) : null;
};
const maskPeso = value => {
  const [whole, ...decimals] = value.replace(/\./g, ',').replace(/[^\d,]/g, '').split(',');
  return decimals.length ? `${whole.slice(0, 3)},${decimals.join('').slice(0, 2)}` : whole.slice(0, 3);
};
const numberLabel = value => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value);
const isOne = value => Math.abs(value - 1) < 1e-9;
const pontos = value => `${numberLabel(value)} ${isOne(value) ? 'ponto' : 'pontos'}`;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const timeOf = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dateTimeLabel = iso => `${dateLabel(isoOf(new Date(iso)))} às ${timeOf(iso)}`;

const data = { encargos: [], docentes: [], atribuicoes: [], visitantes: [], acessos: [] };
const editing = { encargos: null, docentes: null, atribuicoes: null, visitantes: null };
let session = null;
let pendingDelete = null;
let noticeTimer;
let lastActivity = 0;
let lastReload = 0;
let configurado = true;
let senhaProvisoria = '';

const findRow = (kind, id) => data[kind].find(row => row.id === id);
const docenteOf = row => findRow('docentes', row.docenteId);
const encargoOf = row => findRow('encargos', row.encargoId);
const pesoOf = row => validPeso(row.peso) ? row.peso : 0;
const linkedAtribuicoes = (kind, id) => data.atribuicoes.filter(row => (kind === 'docentes' && row.docenteId === id) || (kind === 'encargos' && row.encargoId === id));
const vigentesOf = encargoId => linkedAtribuicoes('encargos', encargoId).filter(row => statusOf(row) === 'vigente');
const overlaps = (a, b) => a.inicio <= b.fim && b.inicio <= a.fim;
const acessosOf = visitanteId => data.acessos.filter(row => row.visitanteId === visitanteId);
const lastAccessOf = visitanteId => acessosOf(visitanteId).reduce((last, row) => (!last || row.entrada > last.entrada ? row : last), null);
const isAdmin = () => session?.perfil === 'admin';
const currentUser = () => session;
const myDocente = () => session?.perfil === 'visitante' ? findRow('docentes', session.docenteId) : null;
const usuarioEmUso = (usuario, ignoreId) => data.visitantes.some(row => row.id !== ignoreId && row.usuario === usuario);

function notify(message) {
  const el = byId('notice');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

/* Comunicação com o servidor */

class ErroApi extends Error {
  constructor(status, mensagem, campo = null) {
    super(mensagem);
    this.status = status;
    this.campo = campo;
  }
}

// Caminhos relativos (api/...) para o ED funcionar também dentro de um subcaminho, como /ed/.
async function api(metodo, caminho, corpo) {
  let resposta;
  try {
    resposta = await fetch(caminho, {
      method: metodo,
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'ED', ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo)
    });
  } catch (_) {
    throw new ErroApi(0, 'Não foi possível falar com o servidor. Verifique a conexão');
  }
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    if (resposta.status === 401 && session) sessaoExpirada();
    throw new ErroApi(resposta.status, dados.erro || 'Não foi possível concluir a operação', dados.campo);
  }
  return dados;
}

async function carregarDados() {
  const recebidos = await api('GET', 'api/dados');
  Object.keys(data).forEach(chave => { data[chave] = Array.isArray(recebidos[chave]) ? recebidos[chave] : []; });
  lastReload = Date.now();
  render();
}

async function recarregar() {
  try {
    await carregarDados();
  } catch (erro) {
    if (erro.status !== 401) notify(erro.message);
  }
}

function mostrarErroApi(prefix, erro) {
  if (erro.status === 401) return;
  const message = byId(`${prefix}-error`);
  message.textContent = erro.message;
  message.hidden = false;
  const campo = erro.campo && byId(`${prefix}-${erro.campo}`);
  if (campo) campo.focus();
}

async function comBotaoOcupado(botao, tarefa) {
  botao.disabled = true;
  try {
    return await tarefa();
  } finally {
    botao.disabled = false;
  }
}

function generatePassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(8))].map(n => alphabet[n % alphabet.length]).join('');
}

const statusBadge = row => `<span class="item-status ${statusOf(row)}">${STATUS_LABEL[statusOf(row)]}</span>`;
const missing = text => `<span class="missing">${text}</span>`;
const muted = text => `<span class="muted">${text}</span>`;
const strong = text => `<span class="cell-strong">${escapeHtml(text)}</span>`;
const pesoCell = row => validPeso(row.peso) ? numberLabel(row.peso) : missing('Sem peso');
const siapeCell = row => row.siape ? escapeHtml(row.siape) : missing('Não informado');
const sub = html => `<span class="cell-sub">${html}</span>`;
const vigenciaCell = row => `<span class="nowrap">${dateLabel(row.inicio)} a</span> <span class="nowrap">${dateLabel(row.fim)}</span>`;
const dateTimeCell = iso => `<span class="nowrap">${dateLabel(isoOf(new Date(iso)))}</span>${sub(timeOf(iso))}`;
const durationOf = row => Math.max(0, Date.parse(row.saida || row.ultimaAtividade || row.entrada) - Date.parse(row.entrada));
const durationLabel = row => {
  const minutes = Math.round(durationOf(row) / 60000);
  const text = minutes < 1 ? 'menos de 1 min' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
  return row.saida ? text : `≈ ${text}`;
};
const situacaoBadge = row => row.situacao === 'ativo' ? '<span class="item-status ativo">Ativo</span>' : '<span class="item-status bloqueado">Bloqueado</span>';

const COLUMNS = {
  encargos: [
    { key: 'nome', label: 'Encargo', wrap: true, value: r => r.nome, cell: r => strong(r.nome) },
    { key: 'peso', label: 'Peso', num: true, value: pesoOf, cell: pesoCell },
    { key: 'atribuicoes', label: 'Atribuições', num: true, value: r => linkedAtribuicoes('encargos', r.id).length, cell: r => String(linkedAtribuicoes('encargos', r.id).length) },
    { key: 'vigentes', label: 'Vigentes', num: true, value: r => vigentesOf(r.id).length, cell: r => vigentesOf(r.id).length ? String(vigentesOf(r.id).length) : muted('0') }
  ],
  docentes: [
    { key: 'nome', label: 'Docente', wrap: true, value: r => r.nome, cell: r => strong(r.nome) },
    { key: 'siape', label: 'SIAPE', value: r => r.siape, cell: siapeCell },
    { key: 'colegiado', label: 'Colegiado', wrap: true, value: r => r.colegiado, cell: r => escapeHtml(r.colegiado) },
    {
      key: 'encargos', label: 'Encargos', num: true, value: r => linkedAtribuicoes('docentes', r.id).length,
      cell: r => `<button type="button" class="link-button" data-action="focus-docente" data-id="${escapeHtml(r.id)}" aria-label="Ver atribuições de ${escapeHtml(r.nome)}">${linkedAtribuicoes('docentes', r.id).length}</button>`
    }
  ],
  atribuicoes: [
    { key: 'docente', label: 'Docente', wrap: true, value: r => docenteOf(r).nome, cell: r => strong(docenteOf(r).nome) + sub(docenteOf(r).siape ? `SIAPE ${escapeHtml(docenteOf(r).siape)}` : missing('SIAPE não informado')) },
    { key: 'encargo', label: 'Encargo', wrap: true, value: r => encargoOf(r).nome, cell: r => escapeHtml(encargoOf(r).nome) + sub(`Portaria ${escapeHtml(r.portaria)}`) },
    { key: 'vigencia', label: 'Vigência', tight: true, value: r => r.inicio, cell: vigenciaCell },
    { key: 'situacao', label: 'Situação', value: r => STATUS_ORDER[statusOf(r)], cell: statusBadge },
    { key: 'peso', label: 'Peso', num: true, value: r => pesoOf(encargoOf(r)), cell: r => pesoCell(encargoOf(r)) }
  ],
  visitantes: [
    { key: 'nome', label: 'Visitante', wrap: true, value: r => r.nome, cell: r => strong(r.nome) + sub(escapeHtml(r.usuario)) },
    { key: 'docente', label: 'Docente', wrap: true, value: r => docenteOf(r)?.nome ?? '', cell: r => docenteOf(r) ? escapeHtml(docenteOf(r).nome) : muted('Sem vínculo') },
    { key: 'situacao', label: 'Situação', value: r => r.situacao, cell: situacaoBadge },
    {
      key: 'acessos', label: 'Acessos', num: true, value: r => acessosOf(r.id).length,
      cell: r => `<button type="button" class="link-button" data-action="focus-visitante" data-id="${escapeHtml(r.id)}" aria-label="Ver acessos de ${escapeHtml(r.nome)}">${acessosOf(r.id).length}</button>`
    },
    { key: 'ultimo', label: 'Último acesso', desc: true, value: r => lastAccessOf(r.id)?.entrada ?? '', cell: r => lastAccessOf(r.id) ? dateTimeCell(lastAccessOf(r.id).entrada) : muted('Nunca') }
  ],
  acessos: [
    { key: 'nome', label: 'Visitante', wrap: true, value: r => r.nome, cell: r => strong(r.nome) + sub(escapeHtml(r.usuario) + (findRow('visitantes', r.visitanteId) ? '' : ' · excluído')) },
    { key: 'entrada', label: 'Entrada', desc: true, value: r => r.entrada, cell: r => dateTimeCell(r.entrada) },
    { key: 'saida', label: 'Saída', desc: true, value: r => r.saida ?? '', cell: r => r.saida ? dateTimeCell(r.saida) : `<span class="muted" title="O visitante fechou o navegador sem clicar em Sair">Não registrada</span>` },
    { key: 'duracao', label: 'Duração', num: true, value: durationOf, cell: durationLabel }
  ]
};
COLUMNS.minhas = COLUMNS.atribuicoes.filter(col => col.key !== 'docente');
const TIEBREAK = {
  encargos: (a, b) => byName(a, b),
  docentes: (a, b) => byName(a, b),
  atribuicoes: (a, b) => byName(docenteOf(a), docenteOf(b)) || byName(encargoOf(a), encargoOf(b)) || b.inicio.localeCompare(a.inicio),
  visitantes: (a, b) => byName(a, b),
  acessos: (a, b) => b.entrada.localeCompare(a.entrada),
  minhas: (a, b) => b.inicio.localeCompare(a.inicio) || byName(encargoOf(a), encargoOf(b))
};
const sortState = {
  encargos: { key: 'nome', dir: 1 },
  docentes: { key: 'nome', dir: 1 },
  atribuicoes: { key: 'docente', dir: 1 },
  visitantes: { key: 'nome', dir: 1 },
  acessos: { key: 'entrada', dir: -1 },
  minhas: { key: 'vigencia', dir: -1 }
};
const ICONS = {
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
  delete: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/></svg>'
};

function searchText(kind, row) {
  if (kind === 'encargos') return row.nome;
  if (kind === 'docentes') return [row.nome, row.siape, row.colegiado].join(' ');
  if (kind === 'visitantes') return [row.nome, row.usuario, docenteOf(row)?.nome, docenteOf(row)?.siape].join(' ');
  if (kind === 'acessos') return [row.nome, row.usuario].join(' ');
  const docente = docenteOf(row);
  const encargo = encargoOf(row);
  return [docente.nome, docente.siape, docente.colegiado, encargo.nome, row.portaria, dateLabel(row.inicio), dateLabel(row.fim)].join(' ');
}

function filterValue(kind, row) {
  if (kind === 'encargos') return vigentesOf(row.id).length ? 'vigente' : 'sem';
  if (kind === 'docentes') return normalized(row.colegiado);
  if (kind === 'visitantes') return row.situacao;
  if (kind === 'acessos') return row.visitanteId;
  return row.docenteId;
}

function compareValues(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR');
}

function filtered(kind) {
  const search = normalized(byId(`${kind}-search`)?.value);
  const filter = byId(`${kind}-filter`).value;
  const period = kind === 'acessos' ? readPeriod('acessos') : null;
  if (period?.error) return [];
  const { key, dir } = sortState[kind];
  const column = COLUMNS[kind].find(col => col.key === key);
  return data[kind]
    .filter(row => normalized(searchText(kind, row)).includes(search) && (filter === 'todos' || filterValue(kind, row) === filter))
    .filter(row => !period || inDateRange(isoOf(new Date(row.entrada)), period))
    .sort((a, b) => dir * compareValues(column.value(a), column.value(b)) || TIEBREAK[kind](a, b));
}

function setOptions(select, first, options) {
  const current = select.value;
  select.innerHTML = first + options.map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join('');
  select.value = [...select.options].some(option => option.value === current) ? current : select.options[0].value;
}

function renderFilters() {
  const colegiados = [...new Set(data.docentes.map(row => row.colegiado.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const colegiadoOptions = colegiados.map(value => [normalized(value), value]);
  const docentes = [...data.docentes].sort(byName);
  const docenteOptions = docentes.map(row => [row.id, row.siape ? `${row.nome} (SIAPE ${row.siape})` : row.nome]);
  const visitantes = new Map(data.acessos.map(row => [row.visitanteId, row.nome]));
  data.visitantes.forEach(row => visitantes.set(row.id, row.nome));
  setOptions(byId('docentes-filter'), '<option value="todos">Todos os colegiados</option>', colegiadoOptions);
  setOptions(byId('ranking-colegiado'), '<option value="todos">Todos os colegiados</option>', colegiadoOptions);
  setOptions(byId('atribuicoes-filter'), '<option value="todos">Todos os docentes</option>', docentes.map(row => [row.id, row.nome]));
  setOptions(byId('atribuicoes-docenteId'), '<option value="">Selecione o docente</option>', docenteOptions);
  setOptions(byId('atribuicoes-encargoId'), '<option value="">Selecione o encargo</option>', [...data.encargos].sort(byName).map(row => [row.id, `${row.nome} (${validPeso(row.peso) ? pontos(row.peso) : 'sem peso'})`]));
  setOptions(byId('visitantes-docenteId'), '<option value="">Sem vínculo</option>', docenteOptions);
  setOptions(byId('acessos-filter'), '<option value="todos">Todos os visitantes</option>', [...visitantes].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')));
}

function titleOf(kind, row) {
  if (kind !== 'atribuicoes') return row.nome;
  return `${docenteOf(row)?.nome ?? '—'} em ${encargoOf(row)?.nome ?? '—'}`;
}

function renderHead(kind) {
  const { key, dir } = sortState[kind];
  const actions = READONLY.has(kind) ? '' : '<th scope="col" class="actions-col"><span class="screen-reader">Ações</span></th>';
  byId(`${kind}-head`).innerHTML = `<tr>${COLUMNS[kind].map(col => {
    const sort = col.key === key ? ` aria-sort="${dir > 0 ? 'ascending' : 'descending'}"` : '';
    return `<th scope="col" class="${col.num ? 'num' : ''}"${sort}><button type="button" data-sort="${col.key}" data-kind="${kind}">${col.label}<span class="sort-mark" aria-hidden="true"></span></button></th>`;
  }).join('')}${actions}</tr>`;
}

function rowHtml(kind, row) {
  const id = escapeHtml(row.id);
  const title = escapeHtml(titleOf(kind, row));
  const cells = COLUMNS[kind].map((col, index) => {
    const classes = [col.num && 'num', col.wrap && 'wrap', col.tight && 'tight'].filter(Boolean).join(' ');
    const tag = index === 0 ? 'th scope="row"' : 'td';
    return `<${tag}${classes ? ` class="${classes}"` : ''}>${col.cell(row)}</${index === 0 ? 'th' : 'td'}>`;
  }).join('');
  const actions = READONLY.has(kind) ? '' : `<td class="actions-col"><div class="row-actions"><button type="button" class="icon-button" data-action="edit" data-kind="${kind}" data-id="${id}" aria-label="Editar ${title}" title="Editar">${ICONS.edit}</button><button type="button" class="icon-button remove" data-action="delete" data-kind="${kind}" data-id="${id}" aria-label="Excluir ${title}" title="Excluir">${ICONS.delete}</button></div></td>`;
  return `<tr${editing[kind] === row.id ? ' class="editing"' : ''}>${cells}${actions}</tr>`;
}

function emptyMessage(kind, searching) {
  if (kind === 'acessos' && readPeriod('acessos').error) return 'Corrija o período';
  if (searching) return kind === 'acessos' ? 'Nenhum acesso encontrado' : 'Nenhum resultado encontrado';
  if (kind === 'atribuicoes' && !data.docentes.length) return 'Cadastre docentes para atribuir encargos';
  if (kind === 'atribuicoes' && !data.encargos.length) return 'Cadastre encargos para atribuir';
  return LABELS[kind].vazio;
}

function renderKind(kind) {
  if (kind === 'minhas') return renderMinhas();
  if (kind === 'acessos') updatePeriodUi('acessos');
  const rows = filtered(kind);
  const searching = byId(`${kind}-search`)?.value.trim() || byId(`${kind}-filter`).value !== 'todos' || (kind === 'acessos' && periodState.acessos.preset !== 'todos');
  const columns = COLUMNS[kind].length + (READONLY.has(kind) ? 0 : 1);
  renderHead(kind);
  byId(`${kind}-count`).textContent = data[kind].length;
  byId(`${kind}-list`).innerHTML = rows.length
    ? rows.map(row => rowHtml(kind, row)).join('')
    : `<tr><td class="empty" colspan="${columns}">${emptyMessage(kind, searching)}</td></tr>`;
  if (kind === 'acessos') {
    const pessoas = new Set(rows.map(row => row.visitanteId)).size;
    byId('acessos-footer').textContent = `${rows.length} ${rows.length === 1 ? 'acesso' : 'acessos'} de ${pessoas} ${pessoas === 1 ? 'visitante' : 'visitantes'}`;
    return;
  }
  byId(`${kind}-footer`).textContent = `${rows.length} ${rows.length === 1 ? 'registro' : 'registros'}${searching ? ` de ${data[kind].length}` : ''}`;
}

const periodState = { ranking: { preset: 'todos' }, acessos: { preset: 'todos' } };
const rankingState = { expanded: new Set() };
const inPeriod = (encargo, period) => (!period.fim || encargo.inicio <= period.fim) && (!period.inicio || encargo.fim >= period.inicio);
const inDateRange = (day, period) => (!period.inicio || day >= period.inicio) && (!period.fim || day <= period.fim);

function presetRange(scope, preset) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  if (preset === 'ano') return [`${year}-01-01`, `${year}-12-31`];
  if (preset === 'semestre') return month < 6 ? [`${year}-01-01`, `${year}-06-30`] : [`${year}-07-01`, `${year}-12-31`];
  if (preset === '12m') return [isoOf(new Date(year - 1, month, now.getDate() + 1)), today()];
  if (preset === 'hoje') return [today(), today()];
  if (preset === '7d') return [isoOf(new Date(year, month, now.getDate() - 6)), today()];
  if (preset === 'mes') return [isoOf(new Date(year, month, 1)), isoOf(new Date(year, month + 1, 0))];
  return ['', ''];
}

function renderScope(scope) {
  if (scope === 'ranking') renderRanking();
  else renderKind('acessos');
}

function applyPreset(scope, preset) {
  const custom = preset === 'personalizado';
  if (!custom) {
    const [inicio, fim] = presetRange(scope, preset);
    byId(`${scope}-inicio`).value = inicio ? dateLabel(inicio) : '';
    byId(`${scope}-fim`).value = fim ? dateLabel(fim) : '';
  }
  periodState[scope].preset = preset;
  byId(`${scope}-custom-range`).hidden = !custom;
  if (!custom) closeCalendar();
  renderScope(scope);
  if (custom) byId(`${scope}-inicio`).focus();
}

function readPeriod(scope) {
  const period = {};
  for (const field of ['inicio', 'fim']) {
    const raw = byId(`${scope}-${field}`).value.trim();
    period[field] = parseDate(raw);
    if (raw.length === 10 && !period[field]) return { error: 'Informe as datas no formato dd/mm/aaaa' };
  }
  if (period.inicio && period.fim && period.fim < period.inicio) return { error: 'A data final deve ser igual ou posterior à inicial' };
  return period;
}

function periodText(period) {
  if (period.inicio && period.fim) return period.inicio === period.fim ? dateLabel(period.inicio) : `${dateLabel(period.inicio)} a ${dateLabel(period.fim)}`;
  if (period.inicio) return `A partir de ${dateLabel(period.inicio)}`;
  if (period.fim) return `Até ${dateLabel(period.fim)}`;
  return 'Todo o período';
}

function updatePeriodUi(scope) {
  const { preset } = periodState[scope];
  document.querySelectorAll(`[data-scope="${scope}"][data-period]`).forEach(button => button.setAttribute('aria-pressed', String(button.dataset.period === preset)));
  const period = readPeriod(scope);
  const error = byId(`${scope}-error`);
  error.textContent = period.error ?? '';
  error.hidden = !period.error;
  byId(`${scope}-printed`).textContent = `Gerado pelo ED em ${dateLabel(today())}`;
  if (!period.error) {
    const hasDates = period.inicio || period.fim;
    byId(`${scope}-period`).textContent = preset === 'todos' || (preset === 'personalizado' && !hasDates) ? 'Todo o período' : periodText(period);
  }
  return period;
}

function rankingRows(period, colegiado = 'todos') {
  const rows = data.docentes
    .filter(docente => colegiado === 'todos' || normalized(docente.colegiado) === colegiado)
    .map(docente => {
      const encargos = linkedAtribuicoes('docentes', docente.id)
        .filter(row => encargoOf(row) && inPeriod(row, period))
        .map(row => ({ ...row, encargo: encargoOf(row) }))
        .sort((a, b) => pesoOf(b.encargo) - pesoOf(a.encargo) || byName(a.encargo, b.encargo) || b.inicio.localeCompare(a.inicio));
      return { docente, encargos, total: encargos.reduce((sum, row) => sum + pesoOf(row.encargo), 0) };
    })
    .sort((a, b) => b.total - a.total || byName(a.docente, b.docente));
  const same = (a, b) => a && b && Math.abs(a.total - b.total) < 1e-9;
  let position = 0;
  rows.forEach((row, index) => {
    if (!same(row, rows[index - 1])) position = index + 1;
    row.position = position;
    row.tied = row.total > 0 && (same(row, rows[index - 1]) || same(row, rows[index + 1]));
  });
  return rows;
}

function rankItemHtml(row, max, mineId) {
  const id = escapeHtml(row.docente.id);
  const expanded = rankingState.expanded.has(row.docente.id);
  const mine = mineId && mineId === row.docente.id;
  const encargos = row.encargos.map(item => `<li><div><span class="rank-encargo-name">${escapeHtml(item.encargo.nome)}</span><span class="rank-encargo-meta">Portaria ${escapeHtml(item.portaria)} · ${dateLabel(item.inicio)} a ${dateLabel(item.fim)}</span></div><span class="rank-encargo-peso">${validPeso(item.encargo.peso) ? numberLabel(item.encargo.peso) : '—'}</span></li>`).join('');
  return `<li class="rank-row${row.position <= 3 ? ' podium' : ''}${expanded ? ' expanded' : ''}${mine ? ' mine' : ''}">
    <button type="button" class="rank-main" data-rank-toggle="${id}" aria-expanded="${expanded}" aria-controls="rank-detail-${id}">
      <span class="rank-pos">${row.position}º</span>
      <span class="rank-who"><span class="rank-name">${escapeHtml(row.docente.nome)}${mine ? ' <small class="you-tag">você</small>' : ''}${row.tied ? ' <small>empate</small>' : ''}</span><span class="rank-meta">${row.docente.siape ? escapeHtml(row.docente.siape) : 'Sem SIAPE'} · ${escapeHtml(row.docente.colegiado)} · ${row.encargos.length} ${row.encargos.length === 1 ? 'encargo' : 'encargos'}</span></span>
      <span class="rank-score"><strong>${numberLabel(row.total)}</strong><small>${isOne(row.total) ? 'ponto' : 'pontos'}</small></span>
      <span class="rank-bar" aria-hidden="true"><span style="width:${Math.max(4, (row.total / max) * 100).toFixed(1)}%"></span></span>
    </button>
    <div class="rank-detail" id="rank-detail-${id}"><ul class="rank-encargos">${encargos}</ul></div>
  </li>`;
}

function minhasRows(docente, period) {
  const { key, dir } = sortState.minhas;
  const column = COLUMNS.minhas.find(col => col.key === key);
  return linkedAtribuicoes('docentes', docente.id)
    .filter(row => encargoOf(row) && inPeriod(row, period))
    .sort((a, b) => dir * compareValues(column.value(a), column.value(b)) || TIEBREAK.minhas(a, b));
}

// Posição do docente no ranking (geral ou do colegiado) no período.
function posicaoDe(docente, period, colegiado = 'todos') {
  const rows = rankingRows(period, colegiado);
  const row = rows.find(item => item.docente.id === docente.id);
  return { row, total: rows.length };
}

const posicaoTexto = ({ row, total }) => row && row.total > 0 ? `${row.position}º de ${total}` : 'Sem pontos';

function renderMinhas() {
  const docente = myDocente();
  byId('secao-minhas').hidden = !docente;
  byId('painel-grid').classList.toggle('with-minhas', Boolean(docente));
  if (!docente) return;
  const period = readPeriod('ranking');
  const todas = linkedAtribuicoes('docentes', docente.id).filter(row => encargoOf(row));
  const rows = period.error ? [] : minhasRows(docente, period);
  renderHead('minhas');
  byId('minhas-count').textContent = rows.length;
  byId('minhas-period').textContent = byId('ranking-period').textContent.split(', ')[0];
  const empty = period.error ? 'Corrija o período' : todas.length ? 'Nenhuma atribuição no período' : 'Nenhuma atribuição cadastrada para você';
  byId('minhas-list').innerHTML = rows.length
    ? rows.map(row => rowHtml('minhas', row)).join('')
    : `<tr><td class="empty" colspan="${COLUMNS.minhas.length}">${empty}</td></tr>`;
  byId('minhas-footer').textContent = `${rows.length} ${rows.length === 1 ? 'atribuição' : 'atribuições'} no período, de ${todas.length} no total`;
}

function renderResumo() {
  const docente = myDocente();
  byId('secao-resumo').hidden = !docente;
  if (!docente) return;
  const period = readPeriod('ranking');
  byId('resumo-nome').textContent = docente.nome;
  byId('resumo-meta').textContent = [docente.siape ? `SIAPE ${docente.siape}` : '', docente.colegiado].filter(Boolean).join(' · ');
  const vigentes = linkedAtribuicoes('docentes', docente.id).filter(row => encargoOf(row) && statusOf(row) === 'vigente');
  const proximoFim = vigentes.reduce((menor, row) => (!menor || row.fim < menor ? row.fim : menor), '');
  byId('resumo-vigentes').innerHTML = `${vigentes.length}${proximoFim ? `<small>próximo fim em ${dateLabel(proximoFim)}</small>` : ''}`;
  if (period.error) {
    ['resumo-pontos', 'resumo-posicao', 'resumo-colegiado'].forEach(id => { byId(id).textContent = '—'; });
  } else {
    const total = minhasRows(docente, period).reduce((sum, row) => sum + pesoOf(encargoOf(row)), 0);
    const geral = posicaoDe(docente, period);
    const doColegiado = posicaoDe(docente, period, normalized(docente.colegiado));
    byId('resumo-pontos').innerHTML = `${numberLabel(total)}<small>${isOne(total) ? 'ponto' : 'pontos'}</small>`;
    const posicaoHtml = info => info.row && info.row.total > 0 ? `${info.row.position}º<small>de ${info.total}</small>` : '<span class="resumo-sem">Sem pontos</span>';
    byId('resumo-posicao').innerHTML = posicaoHtml(geral);
    byId('resumo-colegiado').innerHTML = posicaoHtml(doColegiado);
  }
}

function renderRanking() {
  const period = updatePeriodUi('ranking');
  renderMinhas();
  renderResumo();
  const colegiadoSelect = byId('ranking-colegiado');
  const colegiado = colegiadoSelect.value;
  const list = byId('ranking-list');
  const zero = byId('ranking-zero');
  const footer = byId('ranking-footer');
  if (period.error) {
    list.innerHTML = '<li class="empty">Corrija o período</li>';
    zero.hidden = true;
    footer.textContent = '';
    return;
  }
  if (colegiado !== 'todos') byId('ranking-period').textContent += `, ${colegiadoSelect.selectedOptions[0].textContent}`;
  const mineId = session?.perfil === 'visitante' ? currentUser()?.docenteId : null;
  const rows = rankingRows(period, colegiado);
  const ranked = rows.filter(row => row.total > 0);
  const unranked = rows.filter(row => row.total <= 0);
  if (!data.docentes.length) list.innerHTML = '<li class="empty">Nenhum docente cadastrado</li>';
  else if (!ranked.length) list.innerHTML = '<li class="empty">Nenhum docente pontuou no período</li>';
  else list.innerHTML = ranked.map(row => rankItemHtml(row, ranked[0].total, mineId)).join('');
  zero.hidden = !unranked.length || !ranked.length;
  zero.innerHTML = `<h3>Sem pontos (${unranked.length})</h3><p>${unranked.map(row => escapeHtml(row.docente.nome)).join(', ')}</p>`;
  footer.textContent = rows.length ? `${ranked.length} de ${rows.length} pontuaram · ${pontos(ranked.reduce((sum, row) => sum + row.total, 0))}` : '';
}

function render() {
  renderFilters();
  TABLES.forEach(renderKind);
  renderRanking();
}

function closeForm(kind) {
  editing[kind] = null;
  closeCalendar();
  byId(`${kind}-form-wrap`).hidden = true;
  byId(`${kind}-error`).hidden = true;
  renderKind(kind);
}

function fieldValue(kind, field, row) {
  if (kind === 'atribuicoes' && ['inicio', 'fim'].includes(field)) return dateLabel(row[field]);
  if (field === 'peso') return validPeso(row.peso) ? numberLabel(row.peso).replace(/\./g, '') : '';
  if (field === 'senha') return '';
  return row[field] ?? '';
}

function showForm(kind, id = null) {
  if (!isAdmin()) return;
  const row = id ? findRow(kind, id) : null;
  if (id && !row) return notify('Registro não encontrado');
  if (kind === 'atribuicoes' && (!data.docentes.length || !data.encargos.length)) return notify('Cadastre ao menos um docente e um encargo antes de atribuir');
  editing[kind] = row?.id ?? null;
  const form = byId(`${kind}-form`);
  form.reset();
  byId(`${kind}-error`).hidden = true;
  if (row) FIELDS[kind].forEach(field => { form.elements.namedItem(field).value = fieldValue(kind, field, row); });
  else if (kind === 'atribuicoes' && byId('atribuicoes-filter').value !== 'todos') form.elements.namedItem('docenteId').value = byId('atribuicoes-filter').value;
  if (kind === 'visitantes') {
    ['nome', 'usuario'].forEach(field => delete form.elements.namedItem(field).dataset.auto);
    form.elements.namedItem('senha').placeholder = row ? 'Manter a senha atual' : 'Mínimo de 6 caracteres';
  }
  byId(`${kind}-form-title`).textContent = LABELS[kind][row ? 'editar' : 'novo'];
  const wrap = byId(`${kind}-form-wrap`);
  wrap.hidden = false;
  renderKind(kind);
  wrap.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  byId(`${kind}-${FIELDS[kind][0]}`).focus({ preventScroll: true });
}

function validate(kind, row) {
  if (kind === 'atribuicoes') {
    if (!findRow('docentes', row.docenteId)) return ['Selecione o docente', 'docenteId'];
    if (!findRow('encargos', row.encargoId)) return ['Selecione o encargo', 'encargoId'];
    if (!row.portaria) return ['Informe o número da portaria', 'portaria'];
    if (!validDate(row.inicio)) return ['Informe uma data de início válida no formato dd/mm/aaaa', 'inicio'];
    if (!validDate(row.fim)) return ['Informe uma data de fim válida no formato dd/mm/aaaa', 'fim'];
    if (row.fim < row.inicio) return ['A data final deve ser igual ou posterior à inicial', 'fim'];
    const conflito = data.atribuicoes.find(item => item.id !== editing.atribuicoes && item.docenteId === row.docenteId && item.encargoId === row.encargoId && overlaps(item, row));
    return conflito ? [`Este docente já tem este encargo de ${dateLabel(conflito.inicio)} a ${dateLabel(conflito.fim)}. Ajuste as datas para não sobrepor`, 'inicio'] : null;
  }
  if (kind === 'visitantes') {
    if (row.docenteId && !findRow('docentes', row.docenteId)) return ['Selecione um docente válido', 'docenteId'];
    if (row.docenteId && data.visitantes.some(item => item.id !== editing.visitantes && item.docenteId === row.docenteId)) return ['Este docente já tem um acesso cadastrado', 'docenteId'];
    if (row.nome.length < 3) return ['Informe um nome com pelo menos 3 caracteres', 'nome'];
    if (!validUsuario(row.usuario)) return ['Use de 3 a 30 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado', 'usuario'];
    if (usuarioEmUso(row.usuario, editing.visitantes)) return ['Este usuário já está em uso', 'usuario'];
    if (!editing.visitantes && !row.senha) return ['Defina uma senha para o visitante', 'senha'];
    return row.senha && row.senha.length < 6 ? ['A senha deve ter pelo menos 6 caracteres', 'senha'] : null;
  }
  if (row.nome.length < 3) return ['Informe um nome com pelo menos 3 caracteres', 'nome'];
  if (kind === 'docentes') {
    if (!validSiape(row.siape)) return ['Informe o SIAPE com 7 dígitos numéricos', 'siape'];
    if (data.docentes.some(item => item.id !== editing.docentes && item.siape === row.siape)) return ['Já existe um docente cadastrado com este SIAPE', 'siape'];
    return row.colegiado.length < 2 ? ['Informe o colegiado', 'colegiado'] : null;
  }
  if (data.encargos.some(item => item.id !== editing.encargos && normalized(item.nome) === normalized(row.nome))) return ['Já existe um encargo com este nome', 'nome'];
  return validPeso(row.peso) ? null : ['Informe um peso entre 0,01 e 999 (ex: 2 ou 1,5)', 'peso'];
}

function showError(prefix, error) {
  const message = byId(`${prefix}-error`);
  message.textContent = error[0];
  message.hidden = false;
  byId(`${prefix}-${error[1]}`).focus();
}

async function save(kind, event) {
  event.preventDefault();
  if (!isAdmin()) return;
  const form = byId(`${kind}-form`);
  const values = Object.fromEntries(FIELDS[kind].map(field => [field, String(form.elements.namedItem(field).value).trim()]));
  if (kind === 'encargos') values.peso = parsePeso(values.peso);
  if (kind === 'atribuicoes') ['inicio', 'fim'].forEach(field => { values[field] = parseDate(values[field]); });
  if (kind === 'visitantes') {
    values.usuario = maskUsuario(values.usuario);
    values.docenteId = values.docenteId || null;
  }
  const error = validate(kind, values);
  if (error) return showError(kind, error);
  if (kind === 'visitantes' && !values.senha) delete values.senha;
  const id = editing[kind];
  try {
    await comBotaoOcupado(form.querySelector('[type="submit"]'), () => api(id ? 'PUT' : 'POST', `api/${kind}${id ? `/${encodeURIComponent(id)}` : ''}`, values));
  } catch (erro) {
    if (erro.status === 404) {
      closeForm(kind);
      await recarregar();
      return notify('Registro não encontrado. A lista foi atualizada');
    }
    return mostrarErroApi(kind, erro);
  }
  closeForm(kind);
  await recarregar();
  notify(id ? 'Registro atualizado' : 'Registro adicionado');
}

function askDelete(kind, id) {
  if (!isAdmin()) return;
  const row = findRow(kind, id);
  if (!row) return notify('Registro não encontrado');
  const linked = linkedAtribuicoes(kind, id).length;
  const notes = [];
  if (linked) notes.push(`${linked} ${linked === 1 ? 'atribuição vinculada também será excluída' : 'atribuições vinculadas também serão excluídas'}`);
  if (kind === 'docentes' && data.visitantes.some(item => item.docenteId === id)) notes.push('O acesso de visitante deste docente continua, sem vínculo');
  if (kind === 'visitantes' && acessosOf(id).length) notes.push('O histórico de acessos será mantido no relatório');
  pendingDelete = { kind, id };
  byId('confirm-message').textContent = [`Confirme a exclusão de: "${titleOf(kind, row)}"`, ...notes, 'Esta ação não poderá ser revertida'].join('\n');
  byId('confirm-dialog').showModal();
}

async function confirmDelete() {
  if (!pendingDelete) return;
  const { kind, id } = pendingDelete;
  try {
    await comBotaoOcupado(byId('confirm-yes'), () => api('DELETE', `api/${kind}/${encodeURIComponent(id)}`));
  } catch (erro) {
    if (erro.status === 401) return;
    byId('confirm-dialog').close();
    notify(erro.message);
    if (erro.status === 404) await recarregar();
    return;
  }
  byId('confirm-dialog').close();
  if (editing[kind] === id) closeForm(kind);
  await recarregar();
  if (editing.atribuicoes && !findRow('atribuicoes', editing.atribuicoes)) closeForm('atribuicoes');
  notify('Registro excluído');
}

function showView(view) {
  if (!session) return;
  const allowed = VIEWS_BY_ROLE[session.perfil];
  const current = allowed.includes(view) ? view : allowed[0];
  closeCalendar();
  ALL_VIEWS.forEach(name => { byId(name).hidden = name !== current; });
  document.querySelectorAll('nav [data-view]').forEach(link => {
    link.hidden = !allowed.includes(link.dataset.view);
    if (link.dataset.view === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (current === 'painel') renderRanking();
  if (current === 'visitantes') renderKind('acessos');
}

function goToView(view) {
  showView(view);
  history.replaceState(null, '', `#${view}`);
  window.scrollTo(0, 0);
}

function focusRelated(listKind, id) {
  byId(`${listKind}-filter`).value = id;
  const search = byId(`${listKind}-search`);
  if (search) search.value = '';
  renderKind(listKind);
  const panel = byId(`secao-${listKind}`);
  if (panel.getBoundingClientRect().top < 0 || panel.getBoundingClientRect().top > window.innerHeight * 0.5) panel.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
}

function sortBy(kind, key) {
  const state = sortState[kind];
  const column = COLUMNS[kind].find(col => col.key === key);
  if (state.key === key) state.dir *= -1;
  else Object.assign(state, { key, dir: column.num || column.desc ? -1 : 1 });
  renderKind(kind);
  byId(`${kind}-head`).querySelector(`[data-sort="${key}"]`).focus();
}

/* Relatórios para baixar (PDF ou planilha CSV) com o que está na tela */

const ICON_BAIXAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19.5h14"/></svg>';
const textoNumero = value => numberLabel(value);
const pesoTexto = row => validPeso(row?.peso) ? numberLabel(row.peso) : 'Sem peso';

function filtrosDaTabela(kind) {
  const linhas = [];
  const filtro = byId(`${kind}-filter`);
  const busca = byId(`${kind}-search`)?.value.trim();
  if (filtro && filtro.value !== 'todos') linhas.push(`${kind === 'acessos' ? 'Visitante' : 'Filtro'}: ${filtro.selectedOptions[0].textContent}`);
  if (busca) linhas.push(`Busca: “${busca}”`);
  return linhas;
}

const periodoDoRanking = () => byId('ranking-period').textContent.split(', ')[0];

const RELATORIOS = {
  encargos: () => ({
    titulo: 'Encargos', arquivo: 'encargos', info: filtrosDaTabela('encargos'), vazio: 'Nenhum encargo',
    colunas: [{ titulo: 'Encargo', peso: 3 }, { titulo: 'Peso', num: true }, { titulo: 'Atribuições', num: true }, { titulo: 'Vigentes', num: true }],
    linhas: filtered('encargos').map(row => ({ valores: [row.nome, pesoTexto(row), linkedAtribuicoes('encargos', row.id).length, vigentesOf(row.id).length] }))
  }),
  docentes: () => ({
    titulo: 'Docentes', arquivo: 'docentes', info: filtrosDaTabela('docentes'), vazio: 'Nenhum docente',
    colunas: [{ titulo: 'Docente', peso: 3 }, { titulo: 'SIAPE', peso: 1.1 }, { titulo: 'Colegiado', peso: 2 }, { titulo: 'Atribuições', peso: 1, num: true }],
    linhas: filtered('docentes').map(row => ({ valores: [row.nome, row.siape || '—', row.colegiado, linkedAtribuicoes('docentes', row.id).length] }))
  }),
  atribuicoes: () => ({
    titulo: 'Atribuições', arquivo: 'atribuicoes', info: filtrosDaTabela('atribuicoes'), vazio: 'Nenhuma atribuição', paisagem: true,
    colunas: [{ titulo: 'Docente', peso: 2.4 }, { titulo: 'SIAPE', peso: 0.9 }, { titulo: 'Encargo', peso: 2.4 }, { titulo: 'Portaria', peso: 1.1 }, { titulo: 'Início', peso: 0.95 }, { titulo: 'Fim', peso: 0.95 }, { titulo: 'Situação', peso: 1 }, { titulo: 'Peso', peso: 0.7, num: true }],
    linhas: filtered('atribuicoes').map(row => ({ valores: [docenteOf(row).nome, docenteOf(row).siape || '—', encargoOf(row).nome, row.portaria, dateLabel(row.inicio), dateLabel(row.fim), STATUS_LABEL[statusOf(row)], pesoTexto(encargoOf(row))] }))
  }),
  visitantes: () => ({
    titulo: 'Visitantes', arquivo: 'visitantes', info: filtrosDaTabela('visitantes'), vazio: 'Nenhum visitante', paisagem: true,
    colunas: [{ titulo: 'Visitante', peso: 2.2 }, { titulo: 'Usuário', peso: 1.2 }, { titulo: 'E-mail', peso: 2 }, { titulo: 'Docente', peso: 2.2 }, { titulo: 'Situação', peso: 0.9 }, { titulo: 'Acessos', peso: 0.8, num: true }, { titulo: 'Último acesso', peso: 1.5 }],
    linhas: filtered('visitantes').map(row => ({ valores: [row.nome, row.usuario, row.email || '—', docenteOf(row)?.nome ?? 'Sem vínculo', row.situacao === 'ativo' ? 'Ativo' : 'Bloqueado', acessosOf(row.id).length, lastAccessOf(row.id) ? dateTimeLabel(lastAccessOf(row.id).entrada) : 'Nunca'] }))
  }),
  acessos: () => {
    const period = readPeriod('acessos');
    if (period.error) return { erro: period.error };
    const rows = filtered('acessos');
    return {
      titulo: 'Relatório de acessos', arquivo: 'acessos', vazio: 'Nenhum acesso no período',
      info: [`Período: ${byId('acessos-period').textContent}`, ...filtrosDaTabela('acessos')],
      resumo: [['Acessos', String(rows.length)], ['Visitantes', String(new Set(rows.map(row => row.visitanteId)).size)]],
      colunas: [{ titulo: 'Visitante', peso: 2.4 }, { titulo: 'Usuário', peso: 1.2 }, { titulo: 'Entrada', peso: 1.5 }, { titulo: 'Saída', peso: 1.5 }, { titulo: 'Duração', peso: 1.1, num: true }],
      linhas: rows.map(row => ({ valores: [row.nome, row.usuario, dateTimeLabel(row.entrada), row.saida ? dateTimeLabel(row.saida) : 'Não registrada', durationLabel(row)] }))
    };
  },
  ranking: () => {
    const period = readPeriod('ranking');
    if (period.error) return { erro: period.error };
    const select = byId('ranking-colegiado');
    const rows = rankingRows(period, select.value);
    const ranked = rows.filter(row => row.total > 0);
    const mineId = myDocente()?.id;
    return {
      titulo: 'Ranking de encargos', arquivo: 'ranking', vazio: 'Nenhum docente cadastrado',
      info: [`Período: ${periodoDoRanking()}`, `Colegiado: ${select.value === 'todos' ? 'Todos' : select.selectedOptions[0].textContent}`],
      resumo: [['Docentes', String(rows.length)], ['Pontuaram', String(ranked.length)], ['Total de pontos', textoNumero(ranked.reduce((sum, row) => sum + row.total, 0))]],
      colunas: [{ titulo: 'Posição', peso: 0.75 }, { titulo: 'Docente', peso: 3 }, { titulo: 'SIAPE', peso: 1 }, { titulo: 'Colegiado', peso: 1.7 }, { titulo: 'Encargos', peso: 0.9, num: true }, { titulo: 'Pontos', peso: 0.9, num: true }],
      linhas: rows.map(row => ({
        valores: [row.total > 0 ? `${row.position}º` : '—', `${row.docente.nome}${row.docente.id === mineId ? ' (você)' : ''}`, row.docente.siape || '—', row.docente.colegiado, row.encargos.length, textoNumero(row.total)],
        detalhe: row.encargos.map(item => `${item.encargo.nome} — Portaria ${item.portaria} — ${dateLabel(item.inicio)} a ${dateLabel(item.fim)} — peso ${pesoTexto(item.encargo)}`),
        destaque: row.docente.id === mineId
      })),
      csvExtra: { titulo: 'Encargos no período', valores: rows.map(row => row.encargos.map(item => `${item.encargo.nome} (${pesoTexto(item.encargo)})`).join(' | ')) }
    };
  },
  minhas: () => {
    const docente = myDocente();
    if (!docente) return { erro: 'O seu acesso não está ligado a um docente' };
    const period = readPeriod('ranking');
    if (period.error) return { erro: period.error };
    const rows = minhasRows(docente, period);
    const total = rows.reduce((sum, row) => sum + pesoOf(encargoOf(row)), 0);
    return {
      titulo: `Atribuições de ${docente.nome}`, arquivo: `atribuicoes-${docente.siape || 'docente'}`, vazio: 'Nenhuma atribuição no período',
      info: [`Período: ${periodoDoRanking()}`],
      resumo: [
        ['SIAPE', docente.siape || '—'], ['Colegiado', docente.colegiado], ['Pontos no período', textoNumero(total)],
        ['Posição geral', posicaoTexto(posicaoDe(docente, period))], ['No colegiado', posicaoTexto(posicaoDe(docente, period, normalized(docente.colegiado)))], ['Atribuições no período', String(rows.length)]
      ],
      colunas: [{ titulo: 'Encargo', peso: 3 }, { titulo: 'Portaria', peso: 1.2 }, { titulo: 'Início', peso: 1 }, { titulo: 'Fim', peso: 1 }, { titulo: 'Situação', peso: 1 }, { titulo: 'Peso', peso: 0.7, num: true }],
      linhas: rows.map(row => ({ valores: [encargoOf(row).nome, row.portaria, dateLabel(row.inicio), dateLabel(row.fim), STATUS_LABEL[statusOf(row)], pesoTexto(encargoOf(row))] }))
    };
  }
};

function salvarArquivo(blob, nome) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: nome });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function csvDoRelatorio(modelo) {
  const celula = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const cabecalho = modelo.colunas.map(col => col.titulo);
  const extra = modelo.csvExtra;
  if (extra) cabecalho.push(extra.titulo);
  const linhas = [
    [modelo.titulo],
    ...(modelo.info ?? []).map(texto => [texto]),
    ...(modelo.resumo ?? []).map(([rotulo, valor]) => [`${rotulo}: ${valor}`]),
    [],
    cabecalho,
    ...modelo.linhas.map((row, i) => (extra ? [...row.valores, extra.valores[i]] : row.valores))
  ];
  return new Blob([`\ufeff${linhas.map(linha => linha.map(celula).join(';')).join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
}

function baixarRelatorio(tipo, formato) {
  const modelo = RELATORIOS[tipo]?.();
  if (!modelo) return;
  if (modelo.erro) return notify(modelo.erro);
  const agora = new Date();
  modelo.geradoEm = `Gerado pelo ED em ${dateLabel(today())} às ${timeOf(agora.toISOString())} por ${session.nome}`;
  const nome = `${modelo.arquivo}-ed-${today()}`;
  try {
    if (formato === 'pdf') salvarArquivo(gerarPdf(modelo), `${nome}.pdf`);
    else salvarArquivo(csvDoRelatorio(modelo), `${nome}.csv`);
  } catch (erro) {
    console.error(erro);
    return notify('Não foi possível gerar o arquivo');
  }
  notify(formato === 'pdf' ? 'PDF baixado' : 'Planilha baixada');
}

function montarBotoesBaixar() {
  document.querySelectorAll('.download[data-report]').forEach(el => {
    el.innerHTML = `<button type="button" class="button secondary download-button" aria-haspopup="true" aria-expanded="false">${ICON_BAIXAR}Baixar</button><div class="download-menu" role="menu" hidden><button type="button" role="menuitem" data-download="pdf">PDF</button><button type="button" role="menuitem" data-download="csv">Planilha (CSV)</button></div>`;
  });
}

function fecharMenusBaixar() {
  document.querySelectorAll('.download-menu:not([hidden])').forEach(menu => {
    menu.hidden = true;
    menu.previousElementSibling.setAttribute('aria-expanded', 'false');
  });
}

function posicionarMenuBaixar() {
  const menu = document.querySelector('.download-menu:not([hidden])');
  if (!menu) return;
  const botao = menu.previousElementSibling.getBoundingClientRect();
  const largura = menu.offsetWidth;
  const viewport = document.documentElement.clientWidth;
  menu.style.left = `${Math.max(8, Math.min(botao.right - largura, viewport - largura - 8))}px`;
  const abaixo = botao.bottom + 6;
  menu.style.top = `${abaixo + menu.offsetHeight > window.innerHeight - 8 ? botao.top - menu.offsetHeight - 6 : abaixo}px`;
}

function alternarMenuBaixar(botao) {
  const menu = botao.nextElementSibling;
  const abrir = menu.hidden;
  fecharMenusBaixar();
  if (!abrir) return;
  closeCalendar();
  menu.hidden = false;
  botao.setAttribute('aria-expanded', 'true');
  posicionarMenuBaixar();
  menu.querySelector('button').focus();
}

function openHelp() {
  const role = isAdmin() ? 'admin' : 'visitante';
  const dialogEl = byId('help-dialog');
  dialogEl.querySelectorAll('[data-role]').forEach(el => { el.hidden = el.dataset.role !== role; });
  byId('help-index').innerHTML = [...dialogEl.querySelectorAll('.help-body > section:not([hidden])')]
    .map(section => `<li><a href="#${section.id}" data-help-link="${section.id}">${escapeHtml(section.querySelector('h3').textContent)}</a></li>`).join('');
  closeCalendar();
  dialogEl.showModal();
  dialogEl.querySelector('.help-scroll').scrollTop = 0;
  byId('help-close').focus();
}

/* Sessão e acesso */

function limparSessao() {
  session = null;
  configurado = true;
  Object.keys(data).forEach(chave => { data[chave] = []; });
  TYPES.forEach(kind => {
    editing[kind] = null;
    byId(`${kind}-form-wrap`).hidden = true;
  });
  senhaProvisoria = '';
  ['confirm-dialog', 'help-dialog', 'conta-dialog'].forEach(id => { if (byId(id).open) byId(id).close(); });
  fecharMenusBaixar();
  history.replaceState(null, '', location.pathname + location.search);
}

function sessaoExpirada() {
  limparSessao();
  showLogin('Sua sessão expirou. Entre novamente');
}

function showLogin(aviso = '') {
  closeCalendar();
  clearTimeout(noticeTimer);
  byId('notice').hidden = true;
  byId('app-header').hidden = true;
  ALL_VIEWS.forEach(name => { byId(name).hidden = true; });
  byId('boas-vindas').hidden = false;
  const setup = !configurado;
  byId('troca-form').hidden = true;
  byId('setup-form').hidden = !setup;
  byId('login-form').hidden = setup;
  const erro = byId(setup ? 'setup-error' : 'login-error');
  erro.textContent = aviso;
  erro.hidden = !aviso;
  byId(setup ? 'setup-nome' : 'login-usuario').focus();
}

function startApp() {
  byId('boas-vindas').hidden = true;
  byId('app-header').hidden = false;
  atualizarNomeNoTopo();
  byId('user-role').textContent = isAdmin() ? 'Administrador' : 'Visitante';
  render();
  showView(location.hash.slice(1));
  window.scrollTo(0, 0);
}

function atualizarNomeNoTopo() {
  byId('user-label').textContent = session.nome;
  byId('user-name').setAttribute('aria-label', `Minha conta: ${session.nome}`);
}

async function entrarNoSistema(usuario, senhaUsada = '') {
  session = usuario;
  lastActivity = Date.now();
  if (usuario.trocarSenha) return showTroca(senhaUsada);
  await carregarDados();
  startApp();
}

// Primeiro acesso com senha provisória: só libera o sistema depois de definir uma senha nova.
function showTroca(senhaUsada) {
  closeCalendar();
  senhaProvisoria = senhaUsada;
  byId('app-header').hidden = true;
  ALL_VIEWS.forEach(name => { byId(name).hidden = true; });
  byId('boas-vindas').hidden = false;
  ['login-form', 'setup-form'].forEach(id => { byId(id).hidden = true; });
  const form = byId('troca-form');
  form.reset();
  form.hidden = false;
  byId('troca-error').hidden = true;
  ['troca-usuario-campo', 'troca-nome-campo'].forEach(id => { byId(id).hidden = !isAdmin(); });
  byId('troca-usuario').value = session.usuario ?? '';
  byId('troca-nome').value = session.nome;
  byId('troca-senhaAtual-campo').hidden = Boolean(senhaUsada);
  byId(isAdmin() ? 'troca-usuario' : senhaUsada ? 'troca-novaSenha' : 'troca-senhaAtual').focus();
}

async function definirSenha(event) {
  event.preventDefault();
  const form = byId('troca-form');
  const valor = campo => String(form.elements.namedItem(campo).value);
  const nome = valor('nome').trim();
  const usuario = maskUsuario(valor('usuario'));
  const senhaAtual = senhaProvisoria || valor('senhaAtual');
  const error = isAdmin() && !validUsuario(usuario) ? ['Use de 3 a 30 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado', 'usuario']
    : isAdmin() && nome.length < 3 ? ['Informe um nome com pelo menos 3 caracteres', 'nome']
    : !senhaAtual ? ['Informe a senha provisória', 'senhaAtual']
    : valor('novaSenha').length < 6 ? ['A senha deve ter pelo menos 6 caracteres', 'novaSenha']
    : valor('novaSenha') !== valor('confirmar') ? ['As senhas não conferem', 'confirmar'] : null;
  if (error) {
    if (error[1] === 'senhaAtual') byId('troca-senhaAtual-campo').hidden = false;
    return showError('troca', error);
  }
  try {
    const resposta = await comBotaoOcupado(form.querySelector('[type="submit"]'), () => api('PUT', 'api/conta', {
      ...(isAdmin() ? { nome, usuario } : {}), senhaAtual, novaSenha: valor('novaSenha')
    }));
    senhaProvisoria = '';
    form.reset();
    form.hidden = true;
    session = resposta.usuario;
    await carregarDados();
    startApp();
    notify('Senha definida');
  } catch (erro) {
    if (erro.campo === 'senhaAtual') {
      senhaProvisoria = '';
      byId('troca-senhaAtual-campo').hidden = false;
    }
    mostrarErroApi('troca', erro);
  }
}

function abrirConta() {
  const form = byId('conta-form');
  form.reset();
  byId('conta-error').hidden = true;
  byId('conta-admin-campos').hidden = !isAdmin();
  byId('conta-usuario').value = session.usuario ?? '';
  byId('conta-nome').value = session.nome;
  closeCalendar();
  byId('conta-dialog').showModal();
  byId(isAdmin() ? 'conta-usuario' : 'conta-senhaAtual').focus();
}

async function salvarConta(event) {
  event.preventDefault();
  const form = byId('conta-form');
  const valor = campo => String(form.elements.namedItem(campo).value);
  const nome = valor('nome').trim();
  const usuario = maskUsuario(valor('usuario'));
  const novaSenha = valor('novaSenha');
  const mudouNome = isAdmin() && nome !== session.nome;
  const mudouUsuario = isAdmin() && usuario !== session.usuario;
  const error = isAdmin() && !validUsuario(usuario) ? ['Use de 3 a 30 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado', 'usuario']
    : isAdmin() && nome.length < 3 ? ['Informe um nome com pelo menos 3 caracteres', 'nome']
    : !mudouNome && !mudouUsuario && !novaSenha ? ['Digite uma senha nova' + (isAdmin() ? ' ou altere o usuário ou o nome' : ''), isAdmin() ? 'usuario' : 'novaSenha']
    : !valor('senhaAtual') ? ['Informe a senha atual para confirmar', 'senhaAtual']
    : novaSenha && novaSenha.length < 6 ? ['A senha deve ter pelo menos 6 caracteres', 'novaSenha']
    : novaSenha !== valor('confirmar') ? ['As senhas não conferem', 'confirmar'] : null;
  if (error) return showError('conta', error);
  try {
    const resposta = await comBotaoOcupado(form.querySelector('[type="submit"]'), () => api('PUT', 'api/conta', {
      ...(isAdmin() ? { nome, usuario } : {}), senhaAtual: valor('senhaAtual'), novaSenha
    }));
    session = resposta.usuario;
    atualizarNomeNoTopo();
    byId('conta-dialog').close();
    notify(novaSenha ? 'Senha alterada' : mudouUsuario ? `Usuário alterado para ${session.usuario}` : 'Nome alterado');
  } catch (erro) {
    mostrarErroApi('conta', erro);
  }
}

async function createAdmin(event) {
  event.preventDefault();
  const form = byId('setup-form');
  const values = Object.fromEntries(['nome', 'usuario', 'senha', 'confirmar'].map(field => [field, String(form.elements.namedItem(field).value).trim()]));
  values.usuario = maskUsuario(values.usuario);
  const error = values.nome.length < 3 ? ['Informe um nome com pelo menos 3 caracteres', 'nome']
    : !validUsuario(values.usuario) ? ['Use de 3 a 30 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado', 'usuario']
    : values.senha.length < 6 ? ['A senha deve ter pelo menos 6 caracteres', 'senha']
    : values.senha !== values.confirmar ? ['As senhas não conferem', 'confirmar'] : null;
  if (error) return showError('setup', error);
  try {
    const resposta = await comBotaoOcupado(form.querySelector('[type="submit"]'), () => api('POST', 'api/configurar', { nome: values.nome, usuario: values.usuario, senha: values.senha }));
    form.reset();
    byId('setup-error').hidden = true;
    await entrarNoSistema(resposta.usuario);
    notify('Administrador criado');
  } catch (erro) {
    if (erro.status === 409) {
      configurado = true;
      return showLogin('O administrador já foi criado. Entre com a sua conta');
    }
    mostrarErroApi('setup', erro);
  }
}

async function login(event) {
  event.preventDefault();
  const form = byId('login-form');
  const usuario = maskUsuario(form.elements.namedItem('usuario').value);
  const senha = form.elements.namedItem('senha').value;
  if (!usuario || !senha) return showError('login', ['Informe usuário e senha', usuario ? 'senha' : 'usuario']);
  try {
    const resposta = await comBotaoOcupado(form.querySelector('[type="submit"]'), () => api('POST', 'api/entrar', { usuario, senha }));
    form.reset();
    byId('login-error').hidden = true;
    await entrarNoSistema(resposta.usuario, senha);
  } catch (erro) {
    mostrarErroApi('login', erro);
  }
}

async function logout() {
  try {
    await api('POST', 'api/sair');
  } catch (_) {}
  limparSessao();
  showLogin();
}

// O relatório de acessos usa a última atividade do visitante para estimar a duração.
function touchActivity(force = false) {
  if (session?.perfil !== 'visitante' || (!force && Date.now() - lastActivity < 60000)) return;
  lastActivity = Date.now();
  if (force) {
    fetch('api/atividade', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'X-Requested-With': 'ED' } }).catch(() => {});
    return;
  }
  api('POST', 'api/atividade').catch(() => {});
}

async function iniciar() {
  render();
  try {
    const estado = await api('GET', 'api/sessao');
    configurado = Boolean(estado.configurado);
    if (estado.usuario) return await entrarNoSistema(estado.usuario);
    showLogin();
  } catch (erro) {
    showLogin(erro.message);
  }
}

/* Calendário */

let calendarInput = null;
let calendarMonth;

function closeCalendar() {
  if (calendarInput) calendarInput.parentElement.querySelector('.calendar-button').setAttribute('aria-expanded', 'false');
  byId('date-calendar')?.remove();
  calendarInput = null;
}

function positionCalendar() {
  const popup = byId('date-calendar');
  if (!calendarInput || !popup) return;
  const field = calendarInput.parentElement.getBoundingClientRect();
  const width = popup.offsetWidth;
  const height = popup.offsetHeight;
  const margin = 12;
  const gap = 8;
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = window.innerHeight;
  const left = calendarInput.id.endsWith('fim') ? field.right - width : field.left;
  const roomBelow = viewportHeight - field.bottom - gap;
  const roomAbove = field.top - gap;
  const top = roomBelow >= height || roomBelow >= roomAbove ? field.bottom + gap : field.top - height - gap;
  popup.style.left = `${Math.max(margin, Math.min(left, viewportWidth - width - margin))}px`;
  popup.style.top = `${Math.max(margin, Math.min(top, viewportHeight - height - margin))}px`;
}

function renderCalendar() {
  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();
  const selected = parseDate(calendarInput.value);
  const firstDay = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const title = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(calendarMonth);
  const cells = Array.from({ length: firstDay }, () => '<span></span>');
  for (let day = 1; day <= days; day++) {
    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push(`<button type="button" data-calendar-date="${iso}" aria-label="Escolher ${dateLabel(iso)}" aria-pressed="${iso === selected}" ${iso === today() ? 'aria-current="date"' : ''}>${day}</button>`);
  }
  byId('date-calendar').innerHTML = `<div class="calendar-header"><button type="button" data-calendar-month="-1" aria-label="Mês anterior">‹</button><span>${title}</span><button type="button" data-calendar-month="1" aria-label="Próximo mês">›</button></div><div class="calendar-grid">${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(label => `<span>${label}</span>`).join('')}${cells.join('')}</div>`;
  positionCalendar();
}

function toggleCalendar(id) {
  const input = byId(id);
  if (calendarInput === input) return closeCalendar();
  closeCalendar();
  calendarInput = input;
  const date = parseDate(input.value) || today();
  calendarMonth = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, 1);
  const popup = document.createElement('div');
  popup.id = 'date-calendar';
  popup.className = 'date-calendar';
  popup.setAttribute('role', 'group');
  popup.setAttribute('aria-label', 'Calendário');
  document.body.appendChild(popup);
  input.parentElement.querySelector('.calendar-button').setAttribute('aria-expanded', 'true');
  renderCalendar();
}

/* Eventos */

['atribuicoes-inicio', 'atribuicoes-fim'].forEach(id => {
  byId(id).addEventListener('input', event => { event.target.value = maskDate(event.target.value); });
});
byId('docentes-siape').addEventListener('input', event => { event.target.value = maskSiape(event.target.value); });
byId('encargos-peso').addEventListener('input', event => { event.target.value = maskPeso(event.target.value); });
['visitantes-usuario', 'setup-usuario', 'troca-usuario', 'conta-usuario'].forEach(id => {
  byId(id).addEventListener('input', event => { event.target.value = maskUsuario(event.target.value); });
});
['ranking', 'acessos'].forEach(scope => {
  ['inicio', 'fim'].forEach(field => {
    byId(`${scope}-${field}`).addEventListener('input', event => {
      event.target.value = maskDate(event.target.value);
      periodState[scope].preset = 'personalizado';
      renderScope(scope);
    });
  });
});
byId('visitantes-docenteId').addEventListener('change', event => {
  const docente = findRow('docentes', event.target.value);
  if (!docente) return;
  const form = byId('visitantes-form');
  [['nome', docente.nome], ['usuario', docente.siape]].forEach(([field, value]) => {
    const input = form.elements.namedItem(field);
    if (value && (!input.value || input.value === input.dataset.auto)) {
      input.value = value;
      input.dataset.auto = value;
    }
  });
});
byId('ranking-colegiado').addEventListener('change', renderRanking);
byId('login-form').addEventListener('submit', login);
byId('setup-form').addEventListener('submit', createAdmin);
byId('logout-button').addEventListener('click', logout);
byId('troca-form').addEventListener('submit', definirSenha);
byId('troca-sair').addEventListener('click', logout);
byId('user-name').addEventListener('click', abrirConta);
byId('conta-form').addEventListener('submit', salvarConta);
byId('conta-cancelar').addEventListener('click', () => byId('conta-dialog').close());
byId('conta-sair').addEventListener('click', logout);
byId('conta-dialog').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
byId('help-button').addEventListener('click', openHelp);
byId('welcome-help').addEventListener('click', openHelp);
byId('help-close').addEventListener('click', () => byId('help-dialog').close());
byId('help-dialog').addEventListener('click', event => {
  if (event.target === event.currentTarget) return event.currentTarget.close();
  const link = event.target.closest('[data-help-link]');
  if (!link) return;
  event.preventDefault();
  byId(link.dataset.helpLink).scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
});
window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
window.addEventListener('pagehide', () => touchActivity(true));
document.addEventListener('keydown', () => touchActivity(), true);

TYPES.forEach(kind => {
  byId(`${kind}-search`).addEventListener('input', () => renderKind(kind));
  byId(`${kind}-filter`).addEventListener('change', () => renderKind(kind));
  byId(`${kind}-form`).addEventListener('submit', event => save(kind, event));
});
byId('acessos-filter').addEventListener('change', () => renderKind('acessos'));

document.addEventListener('click', event => {
  touchActivity();
  const downloadButton = event.target.closest('.download-button');
  if (downloadButton) return alternarMenuBaixar(downloadButton);
  const downloadItem = event.target.closest('[data-download]');
  if (downloadItem) {
    fecharMenusBaixar();
    return baixarRelatorio(downloadItem.closest('.download').dataset.report, downloadItem.dataset.download);
  }
  if (!event.target.closest('.download-menu')) fecharMenusBaixar();
  const calendarButton = event.target.closest('[data-calendar-for]');
  if (calendarButton) return toggleCalendar(calendarButton.dataset.calendarFor);
  const generate = event.target.closest('[data-gen-password]');
  if (generate) {
    const input = byId('visitantes-senha');
    input.value = generatePassword();
    input.focus();
    input.select();
    return;
  }
  const monthButton = event.target.closest('[data-calendar-month]');
  if (monthButton) {
    calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + Number(monthButton.dataset.calendarMonth), 1);
    return renderCalendar();
  }
  const dayButton = event.target.closest('[data-calendar-date]');
  if (dayButton) {
    calendarInput.value = dateLabel(dayButton.dataset.calendarDate);
    calendarInput.dispatchEvent(new Event('input', { bubbles: true }));
    closeCalendar();
    return;
  }
  if (calendarInput && !event.target.closest('.date-control, #date-calendar')) closeCalendar();
  const viewLink = event.target.closest('[data-view]');
  if (viewLink) {
    event.preventDefault();
    return goToView(viewLink.dataset.view);
  }
  const sortButton = event.target.closest('[data-sort]');
  if (sortButton) return sortBy(sortButton.dataset.kind, sortButton.dataset.sort);
  const periodButton = event.target.closest('[data-period]');
  if (periodButton) return applyPreset(periodButton.dataset.scope, periodButton.dataset.period);
  const rankToggle = event.target.closest('[data-rank-toggle]');
  if (rankToggle) {
    const id = rankToggle.dataset.rankToggle;
    const open = !rankingState.expanded.has(id);
    if (open) rankingState.expanded.add(id);
    else rankingState.expanded.delete(id);
    rankToggle.setAttribute('aria-expanded', String(open));
    rankToggle.parentElement.classList.toggle('expanded', open);
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button || !isAdmin()) return;
  const { action, kind, id } = button.dataset;
  if (action === 'focus-docente') return focusRelated('atribuicoes', id);
  if (action === 'focus-visitante') return focusRelated('acessos', id);
  if (!TYPES.includes(kind)) return;
  if (action === 'new') showForm(kind);
  if (action === 'edit') showForm(kind, id);
  if (action === 'cancel') closeForm(kind);
  if (action === 'delete') askDelete(kind, id);
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  closeCalendar();
  const aberto = document.querySelector('.download-menu:not([hidden])');
  if (aberto) {
    fecharMenusBaixar();
    aberto.previousElementSibling.focus();
  }
});
window.addEventListener('resize', () => { positionCalendar(); fecharMenusBaixar(); });
window.addEventListener('scroll', () => { positionCalendar(); posicionarMenuBaixar(); }, true);

const dialog = byId('confirm-dialog');
byId('confirm-cancel').addEventListener('click', () => dialog.close());
byId('confirm-yes').addEventListener('click', confirmDelete);
dialog.addEventListener('close', () => { pendingDelete = null; });
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && session && Date.now() - lastReload > 30000) recarregar();
});

// Botões "Portal Gateway" (tela de entrada e topo): voltam à seleção de sistemas.
if (!['localhost', '127.0.0.1'].includes(location.hostname)) {
  const portal = `${location.protocol}//gateway.${location.hostname.replace(/^ed\./, '')}`;
  ['gateway-link', 'welcome-portal'].forEach(id => { byId(id).href = portal; });
}

montarBotoesBaixar();
iniciar();
