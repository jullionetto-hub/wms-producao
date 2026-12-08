// Define as queries de criação de todas as tabelas do sistema.

export const TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS usuarios (
    id                      SERIAL PRIMARY KEY,
    nome                    TEXT NOT NULL,
    login                   TEXT NOT NULL UNIQUE,
    senha_hash              TEXT NOT NULL,
    perfil                  TEXT NOT NULL DEFAULT 'separador',
    subtipo_repositor       TEXT DEFAULT 'geral',
    perfis_acesso           TEXT DEFAULT '',
    turno                   TEXT DEFAULT 'Manha',
    status                  TEXT DEFAULT 'ativo',
    senha_temporaria        BOOLEAN DEFAULT false,
    senha_temporaria_expira TIMESTAMPTZ,
    data_cadastro           TIMESTAMP DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS separadores (
    id            SERIAL PRIMARY KEY,
    nome          TEXT NOT NULL,
    matricula     TEXT NOT NULL UNIQUE,
    turno         TEXT DEFAULT 'Manha',
    status        TEXT DEFAULT 'ativo',
    usuario_id    INTEGER REFERENCES usuarios(id),
    data_cadastro TIMESTAMP DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS pedidos (
    id                         SERIAL PRIMARY KEY,
    numero_pedido              TEXT NOT NULL UNIQUE,
    separador_id               INTEGER REFERENCES separadores(id),
    status                     TEXT DEFAULT 'pendente',
    pontuacao                  INTEGER DEFAULT 0,
    itens                      INTEGER DEFAULT 0,
    rua                        TEXT DEFAULT '',
    numero_caixa               TEXT DEFAULT '',
    cliente                    TEXT DEFAULT '',
    transportadora             TEXT DEFAULT '',
    aguardando_desde           TEXT DEFAULT '',
    iniciado_em                TEXT DEFAULT '',
    concluido_em               TEXT DEFAULT '',
    tem_prime                  BOOLEAN DEFAULT false,
    tempo_aguardando_min       INTEGER DEFAULT 0,
    aguardando_repositor_desde TEXT DEFAULT '',
    status_embalagem           TEXT DEFAULT 'nao_iniciado',
    embalado_em                TEXT DEFAULT '',
    embalado_por               TEXT DEFAULT '',
    data_pedido                TEXT,
    hora_pedido                TEXT,
    ordem_fila                 INTEGER DEFAULT 0,
    data_criacao               TIMESTAMP DEFAULT NOW()
  )`,

  // Separação por lote (formação automática) — agrupa vários pedidos formados
  // por proximidade de rua num pacote só, atribuído a um separador. A tabela
  // só guarda quem "dono" do lote; os pedidos em si apontam de volta via
  // pedidos.lote_id (ver migrate.js).
  `CREATE TABLE IF NOT EXISTS lotes_separacao (
    id            SERIAL PRIMARY KEY,
    separador_id  INTEGER,
    status        TEXT DEFAULT 'aguardando',
    criado_em     TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS itens_pedido (
    id              SERIAL PRIMARY KEY,
    pedido_id       INTEGER NOT NULL REFERENCES pedidos(id),
    codigo          TEXT,
    descricao       TEXT,
    endereco        TEXT,
    quantidade      INTEGER DEFAULT 1,
    status          TEXT DEFAULT 'pendente',
    obs             TEXT DEFAULT '',
    qtd_falta       INTEGER DEFAULT 0,
    hora_verificado TEXT
  )`,

  `CREATE TABLE IF NOT EXISTS avisos_repositor (
    id             SERIAL PRIMARY KEY,
    item_id        INTEGER NOT NULL REFERENCES itens_pedido(id),
    pedido_id      INTEGER NOT NULL REFERENCES pedidos(id),
    numero_pedido  TEXT,
    separador_id   INTEGER,
    separador_nome TEXT,
    codigo         TEXT,
    descricao      TEXT,
    endereco       TEXT,
    quantidade     INTEGER,
    obs            TEXT DEFAULT '',
    status         TEXT DEFAULT 'pendente',
    hora_aviso     TEXT,
    hora_reposto   TEXT,
    data_aviso     TEXT,
    qtd_encontrada INTEGER DEFAULT 0,
    repositor_nome TEXT DEFAULT '',
    quem_pegou     TEXT DEFAULT '',
    quem_guardou   TEXT DEFAULT '',
    forma_envio    TEXT DEFAULT '',
    situacao       TEXT DEFAULT '',
    lido_separador BOOLEAN DEFAULT false,
    ordem_manual   INTEGER DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS checkout (
    id             SERIAL PRIMARY KEY,
    numero_caixa   TEXT NOT NULL,
    pedido_id      INTEGER NOT NULL REFERENCES pedidos(id),
    numero_pedido  TEXT NOT NULL,
    separador_nome TEXT DEFAULT '',
    operador_nome  TEXT DEFAULT '',
    status         TEXT DEFAULT 'pendente',
    hora_criacao   TEXT,
    hora_checkout  TEXT,
    data_checkout  TEXT
  )`,

  // Histórico de itens marcados como errados na conferência do checkout —
  // não afeta pontuação/ranking automaticamente, é só registro consultável
  // por separador/pedido. Vira ocorrência formal só se um supervisor decidir.
  `CREATE TABLE IF NOT EXISTS checkout_itens_conferencia (
    id             SERIAL PRIMARY KEY,
    checkout_id    INTEGER NOT NULL REFERENCES checkout(id),
    item_id        INTEGER NOT NULL REFERENCES itens_pedido(id),
    pedido_id      INTEGER NOT NULL REFERENCES pedidos(id),
    numero_pedido  TEXT DEFAULT '',
    item_codigo    TEXT DEFAULT '',
    item_descricao TEXT DEFAULT '',
    separador_nome TEXT DEFAULT '',
    operador_nome  TEXT DEFAULT '',
    data           TEXT,
    hora           TEXT,
    UNIQUE(checkout_id, item_id)
  )`,

  `CREATE TABLE IF NOT EXISTS embalagem (
    id             SERIAL PRIMARY KEY,
    pedido_id      INTEGER REFERENCES pedidos(id),
    numero_pedido  TEXT NOT NULL,
    embalado_por   TEXT NOT NULL,
    embalado_em    TEXT NOT NULL,
    data_embalagem TEXT NOT NULL,
    cliente        TEXT DEFAULT '',
    transportadora TEXT DEFAULT '',
    is_drive       BOOLEAN DEFAULT false,
    is_prime       BOOLEAN DEFAULT false,
    criado_em      TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS auditoria (
    id            SERIAL PRIMARY KEY,
    usuario_id    INTEGER,
    usuario_login TEXT,
    usuario_nome  TEXT,
    acao          TEXT NOT NULL,
    entidade      TEXT,
    entidade_id   INTEGER,
    dados_antes   JSONB,
    dados_depois  JSONB,
    ip            TEXT,
    data          TEXT,
    hora          TEXT,
    created_at    TIMESTAMP DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS relatorios_diarios (
    id                     SERIAL PRIMARY KEY,
    data                   TEXT UNIQUE NOT NULL,
    total_pedidos          INTEGER DEFAULT 0,
    pedidos_concluidos     INTEGER DEFAULT 0,
    pedidos_pendentes      INTEGER DEFAULT 0,
    total_itens            INTEGER DEFAULT 0,
    total_faltas           INTEGER DEFAULT 0,
    faltas_abastecidas     INTEGER DEFAULT 0,
    faltas_nao_encontradas INTEGER DEFAULT 0,
    total_checkouts        INTEGER DEFAULT 0,
    separadores_ativos     INTEGER DEFAULT 0,
    dados_json             JSONB,
    gerado_em              TIMESTAMP DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS diario_bordo (
    id               SERIAL PRIMARY KEY,
    data             TEXT NOT NULL,
    turno            TEXT NOT NULL,
    supervisor       TEXT NOT NULL,
    dados            JSONB NOT NULL DEFAULT '{}',
    observacoes      TEXT DEFAULT '',
    leu_anterior     BOOLEAN DEFAULT false,
    status           TEXT DEFAULT 'rascunho',
    enviado_em       TIMESTAMPTZ,
    prazo_validacao  TIMESTAMPTZ,
    criado_em        TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS diario_validacoes (
    id               SERIAL PRIMARY KEY,
    diario_id        INTEGER NOT NULL UNIQUE REFERENCES diario_bordo(id) ON DELETE CASCADE,
    validador        TEXT DEFAULT '',
    turno_validador  TEXT DEFAULT '',
    status           TEXT DEFAULT 'pendente',
    itens            JSONB DEFAULT '[]'::jsonb,
    pontuacao        INTEGER,
    obs_geral        TEXT DEFAULT '',
    prazo            TIMESTAMPTZ NOT NULL,
    validado_em      TIMESTAMPTZ,
    criado_em        TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS diario_fotos (
    id         SERIAL PRIMARY KEY,
    diario_id  INTEGER NOT NULL REFERENCES diario_bordo(id) ON DELETE CASCADE,
    origem     TEXT NOT NULL DEFAULT 'diario',
    secao      TEXT NOT NULL,
    mime       TEXT NOT NULL DEFAULT 'image/jpeg',
    dados      BYTEA NOT NULL,
    autor      TEXT DEFAULT '',
    criado_em  TIMESTAMPTZ DEFAULT NOW()
  )`,
  'CREATE INDEX IF NOT EXISTS idx_diario_fotos_diario ON diario_fotos(diario_id)',

  // Recado da gestão: UMA informação (texto + fotos) que aparece no Diário de Bordo dos 3 turnos ao mesmo
  // tempo, até a gestão encerrar. Separado dos diários (que são por data + turno).
  `CREATE TABLE IF NOT EXISTS diario_recados (
    id         SERIAL PRIMARY KEY,
    titulo     TEXT NOT NULL DEFAULT '',
    texto      TEXT NOT NULL DEFAULT '',
    autor      TEXT DEFAULT '',
    ativo      BOOLEAN NOT NULL DEFAULT true,
    criado_em  TIMESTAMPTZ DEFAULT NOW(),
    editado_em TIMESTAMPTZ,
    encerrado_em TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS diario_recado_fotos (
    id         SERIAL PRIMARY KEY,
    recado_id  INTEGER NOT NULL REFERENCES diario_recados(id) ON DELETE CASCADE,
    mime       TEXT NOT NULL DEFAULT 'image/jpeg',
    dados      BYTEA NOT NULL,
    autor      TEXT DEFAULT '',
    criado_em  TIMESTAMPTZ DEFAULT NOW()
  )`,
  'CREATE INDEX IF NOT EXISTS idx_diario_recado_fotos_recado ON diario_recado_fotos(recado_id)',

  // Quem abriu/viu cada diário de bordo (uma linha por pessoa e diário; visto_em
  // guarda a última vez). Alimenta o "Visto por" da lista de diários.
  `CREATE TABLE IF NOT EXISTS diario_visualizacoes (
    id            SERIAL PRIMARY KEY,
    diario_id     INTEGER NOT NULL REFERENCES diario_bordo(id) ON DELETE CASCADE,
    usuario_id    INTEGER,
    usuario_nome  TEXT NOT NULL,
    turno         TEXT DEFAULT '',
    visto_em      TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(diario_id, usuario_id)
  )`,

  `CREATE TABLE IF NOT EXISTS passagem_turno (
    id                    SERIAL PRIMARY KEY,
    data                  TEXT NOT NULL,
    turno                 TEXT NOT NULL,
    supervisor            TEXT NOT NULL,
    supervisor_id         INTEGER,
    pedidos_separados     INTEGER DEFAULT 0,
    checkouts_feitos      INTEGER DEFAULT 0,
    faltas_abertas        INTEGER DEFAULT 0,
    faltas_resolvidas     INTEGER DEFAULT 0,
    embalagem             INTEGER DEFAULT 0,
    separadores_presentes TEXT DEFAULT '',
    ocorrencias           TEXT DEFAULT '',
    status                TEXT DEFAULT 'pendente',
    criado_em             TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(data, turno)
  )`,

  `CREATE TABLE IF NOT EXISTS validacao_passagem (
    id                  SERIAL PRIMARY KEY,
    passagem_id         INTEGER REFERENCES passagem_turno(id),
    turno_entrando      TEXT NOT NULL,
    supervisor_entrando TEXT NOT NULL,
    supervisor_id       INTEGER,
    resultados          JSONB DEFAULT '{}',
    obs_geral           TEXT DEFAULT '',
    pontos_perdidos     INTEGER DEFAULT 0,
    validado_em         TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS placar_turno (
    id     SERIAL PRIMARY KEY,
    turno  TEXT NOT NULL UNIQUE,
    pontos INTEGER DEFAULT 1000
  )`,

  `CREATE TABLE IF NOT EXISTS sessoes_trabalho (
    id            SERIAL PRIMARY KEY,
    usuario_id    INTEGER REFERENCES usuarios(id),
    usuario_nome  TEXT,
    usuario_login TEXT,
    perfil        TEXT NOT NULL,
    turno         TEXT DEFAULT 'Manha',
    login_em      TIMESTAMPTZ DEFAULT NOW(),
    logout_em     TIMESTAMPTZ,
    duracao_min   INTEGER,
    data          TEXT,
    ip            TEXT
  )`,

  `CREATE TABLE IF NOT EXISTS configuracoes (
    chave     TEXT PRIMARY KEY,
    valor     TEXT NOT NULL,
    descricao TEXT DEFAULT ''
  )`,

  /* ── Entrada Manual de Estoque ────────────────────────────────────────── */
  `CREATE TABLE IF NOT EXISTS entrada_manual_lotes (
    id               SERIAL PRIMARY KEY,
    nome             TEXT    DEFAULT '',
    data_entrada     DATE    NOT NULL,
    criado_por       TEXT    DEFAULT '',
    responsavel      TEXT    DEFAULT '',
    total_itens      INTEGER DEFAULT 0,
    itens_concluidos INTEGER DEFAULT 0,
    status           TEXT    DEFAULT 'aberto',
    criado_em        TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS entrada_manual_itens (
    id                   SERIAL PRIMARY KEY,
    lote_id              INTEGER REFERENCES entrada_manual_lotes(id) ON DELETE CASCADE,
    codigo               TEXT    NOT NULL,
    descricao            TEXT    DEFAULT '',
    quantidade_esperada  INTEGER NOT NULL DEFAULT 1,
    quantidade_abastecida INTEGER DEFAULT 0,
    endereco             TEXT    DEFAULT '',
    status               TEXT    DEFAULT 'pendente',
    responsavel          TEXT    DEFAULT '',
    confirmado_em        TIMESTAMPTZ,
    obs                  TEXT    DEFAULT '',
    criado_em            TIMESTAMPTZ DEFAULT NOW()
  )`,

  /* ── Colmeias — estoque manual por SKU que abate conforme os pedidos com
     aquele código são concluídos (ver saldo calculado em routes/colmeias.js,
     não uma coluna aqui: evita ficar desincronizado se um pedido for
     cancelado/editado depois). quantidade_total é cumulativa (soma de todo
     abastecimento já feito), nunca resetada. */
  `CREATE TABLE IF NOT EXISTS colmeias (
    id               SERIAL PRIMARY KEY,
    codigo           TEXT NOT NULL,
    descricao        TEXT DEFAULT '',
    endereco         TEXT DEFAULT '',
    quantidade_total INTEGER NOT NULL DEFAULT 0,
    estoque_minimo   INTEGER NOT NULL DEFAULT 0,
    criado_por       TEXT DEFAULT '',
    status           TEXT DEFAULT 'ativo',
    criado_em        TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS colmeias_abastecimentos (
    id           SERIAL PRIMARY KEY,
    colmeia_id   INTEGER NOT NULL REFERENCES colmeias(id) ON DELETE CASCADE,
    quantidade   INTEGER NOT NULL,
    criado_por   TEXT DEFAULT '',
    criado_em    TIMESTAMPTZ DEFAULT NOW()
  )`,

  /* ── Catálogo de Produtos (barras.xlsx) ─────────────────────────────── */
  /* ── Troca de item em falta: o que foi oferecido ao cliente e o que ele respondeu ──
     Uma linha por aviso de falta. O telefone do cliente NÃO é guardado. */
  `CREATE TABLE IF NOT EXISTS substituicoes (
    id                SERIAL PRIMARY KEY,
    aviso_id          INTEGER NOT NULL UNIQUE,
    numero_pedido     TEXT DEFAULT '',
    codigo_original   TEXT DEFAULT '',
    codigo_substituto TEXT DEFAULT '',
    nome_substituto   TEXT DEFAULT '',
    quantidade        INTEGER DEFAULT 1,
    preco_original    NUMERIC DEFAULT 0,
    preco_substituto  NUMERIC DEFAULT 0,
    status            TEXT NOT NULL DEFAULT 'contatado',
    registrado_por    TEXT DEFAULT '',
    criado_em         TIMESTAMPTZ DEFAULT NOW(),
    atualizado_em     TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS produtos (
    id            SERIAL PRIMARY KEY,
    codigo        TEXT NOT NULL UNIQUE,
    codigo_barras TEXT DEFAULT '',
    nome          TEXT DEFAULT '',
    saldo         NUMERIC DEFAULT 0,
    disponivel    NUMERIC DEFAULT 0,
    localizacao   TEXT DEFAULT '',
    atualizado_em TIMESTAMPTZ DEFAULT NOW()
  )`,

  /* ── Inventário Físico ────────────────────────────────────────────────── */
  `CREATE TABLE IF NOT EXISTS inventario_sessoes (
    id           SERIAL PRIMARY KEY,
    nome         TEXT DEFAULT '',
    criado_por   TEXT DEFAULT '',
    status       TEXT DEFAULT 'aberto',
    total_itens  INTEGER DEFAULT 0,
    contados     INTEGER DEFAULT 0,
    criado_em    TIMESTAMPTZ DEFAULT NOW(),
    concluido_em TIMESTAMPTZ
  )`,

  `CREATE TABLE IF NOT EXISTS inventario_itens (
    id            SERIAL PRIMARY KEY,
    sessao_id     INTEGER NOT NULL REFERENCES inventario_sessoes(id) ON DELETE CASCADE,
    codigo        TEXT NOT NULL,
    nome          TEXT DEFAULT '',
    codigo_barras TEXT DEFAULT '',
    localizacao   TEXT DEFAULT '',
    saldo_sistema NUMERIC DEFAULT 0,
    qtd_contada   NUMERIC,
    status        TEXT DEFAULT 'pendente',
    contado_por   TEXT DEFAULT '',
    contado_em    TIMESTAMPTZ,
    obs           TEXT DEFAULT ''
  )`,

  /* ── Dash Logística ───────────────────────────────────────────────────── */
  `CREATE TABLE IF NOT EXISTS faturamento_pedidos (
    id            SERIAL PRIMARY KEY,
    numero_pedido TEXT    DEFAULT '',
    faturado      NUMERIC(14,2) DEFAULT 0,
    itens         INTEGER DEFAULT 0,
    data_fat      DATE    NOT NULL,
    hora_fat      TEXT    DEFAULT '',
    usuario       TEXT    NOT NULL,
    turno         TEXT    NOT NULL DEFAULT '?',
    nome_usuario  TEXT    DEFAULT '',
    status_ped    TEXT    DEFAULT '',
    importado_em  TIMESTAMPTZ DEFAULT NOW(),
    importado_por TEXT    DEFAULT ''
  )`,

  `CREATE TABLE IF NOT EXISTS fat_importacoes (
    id             SERIAL PRIMARY KEY,
    nome_arquivo   TEXT    DEFAULT '',
    ini            DATE    NOT NULL,
    fim            DATE    NOT NULL,
    total_registros INTEGER DEFAULT 0,
    importado_por  TEXT    DEFAULT '',
    importado_em   TIMESTAMPTZ DEFAULT NOW()
  )`,

  /* ── Checklist das Caixas (estações de trabalho: computador, mouse,
     impressora etc.) — "numero" identifica a estação (1 a 10), sem relação
     com checkout.numero_caixa (que é a caixa física de despacho do pedido). */
  `CREATE TABLE IF NOT EXISTS checklist_caixas (
    id                  SERIAL PRIMARY KEY,
    numero              INTEGER NOT NULL,
    data                TEXT NOT NULL,
    hora                TEXT DEFAULT '',
    usuario_nome        TEXT DEFAULT '',
    operador_nome       TEXT DEFAULT '',
    turno               TEXT DEFAULT '',
    organizada          BOOLEAN DEFAULT true,
    limpa               BOOLEAN DEFAULT true,
    produtos_espalhados BOOLEAN DEFAULT false,
    objetos_indevidos   BOOLEAN DEFAULT false,
    observacoes         TEXT DEFAULT '',
    criado_em           TIMESTAMPTZ DEFAULT NOW()
  )`,

  /* ── Matriz de Responsabilidades — migrado do serviço externo para dentro
     do WMS. "origem_id" guarda o id original de lá, só pra conferência da
     migração e pra permitir rodar de novo sem duplicar (idempotência). */
  `CREATE TABLE IF NOT EXISTS mz_colaboradores (
    id         SERIAL PRIMARY KEY,
    origem_id  INTEGER UNIQUE,
    nome       TEXT NOT NULL,
    cargo      TEXT DEFAULT '',
    tier       TEXT DEFAULT 'analista',
    area       TEXT DEFAULT '',
    turno      TEXT,
    ativo      BOOLEAN DEFAULT true,
    vaga       BOOLEAN DEFAULT false,
    criado_em  TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS mz_banco_horas_periodo (
    id           SERIAL PRIMARY KEY,
    inicio_label TEXT DEFAULT '',
    fim_label    TEXT DEFAULT ''
  )`,

  `CREATE TABLE IF NOT EXISTS mz_banco_horas (
    id             SERIAL PRIMARY KEY,
    colaborador_id INTEGER NOT NULL REFERENCES mz_colaboradores(id) ON DELETE CASCADE,
    saldo_atual    INTEGER DEFAULT 0,
    delta          INTEGER DEFAULT 0,
    updated_at     TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(colaborador_id)
  )`,

  `CREATE TABLE IF NOT EXISTS mz_ferias (
    id             SERIAL PRIMARY KEY,
    colaborador_id INTEGER NOT NULL REFERENCES mz_colaboradores(id) ON DELETE CASCADE,
    tipo           TEXT NOT NULL,
    data_inicio    DATE,
    dias           INTEGER,
    UNIQUE(colaborador_id, tipo)
  )`,

  `CREATE TABLE IF NOT EXISTS mz_classificacoes (
    id             SERIAL PRIMARY KEY,
    colaborador_id INTEGER NOT NULL REFERENCES mz_colaboradores(id) ON DELETE CASCADE,
    periodo_label  TEXT NOT NULL,
    absenteismo    TEXT,
    performance    TEXT,
    comportamento  TEXT,
    UNIQUE(colaborador_id, periodo_label)
  )`,

  `CREATE TABLE IF NOT EXISTS mz_ausencias (
    id             SERIAL PRIMARY KEY,
    origem_id      INTEGER UNIQUE,
    colaborador_id INTEGER NOT NULL REFERENCES mz_colaboradores(id) ON DELETE CASCADE,
    periodo_label  TEXT NOT NULL,
    dias           INTEGER DEFAULT 1,
    data           TEXT DEFAULT '',
    motivo         TEXT DEFAULT ''
  )`,

  `CREATE TABLE IF NOT EXISTS mz_feedbacks (
    id                      SERIAL PRIMARY KEY,
    origem_id               INTEGER UNIQUE,
    colaborador_id          INTEGER NOT NULL REFERENCES mz_colaboradores(id) ON DELETE CASCADE,
    autor_nome              TEXT DEFAULT '',
    mes                     TEXT DEFAULT '',
    cargo_snapshot          TEXT DEFAULT '',
    area_snapshot           TEXT DEFAULT '',
    meta                    INTEGER,
    entregue                INTEGER,
    pontos_positivos        TEXT DEFAULT '',
    pontos_construtivos     TEXT DEFAULT '',
    absenteismo_mes         TEXT DEFAULT '',
    retorno_antecipado      TEXT DEFAULT '',
    atrasos                 INTEGER,
    faltas_injustificadas   INTEGER,
    ausencias_justificadas  INTEGER,
    recorrencia_ausencia    TEXT DEFAULT '',
    outros_pontos           TEXT DEFAULT '',
    saldo_banco_horas       TEXT DEFAULT '',
    combinado_mes           TEXT DEFAULT '',
    criado_em               TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS mz_areas (
    id        SERIAL PRIMARY KEY,
    origem_id INTEGER UNIQUE,
    nome      TEXT NOT NULL UNIQUE,
    ordem     INTEGER DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS mz_roles (
    id        SERIAL PRIMARY KEY,
    origem_id INTEGER UNIQUE,
    area_id   INTEGER NOT NULL REFERENCES mz_areas(id) ON DELETE CASCADE,
    nome      TEXT NOT NULL,
    ordem     INTEGER DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS mz_atividades (
    id        SERIAL PRIMARY KEY,
    origem_id INTEGER UNIQUE,
    area_id   INTEGER NOT NULL REFERENCES mz_areas(id) ON DELETE CASCADE,
    nome      TEXT NOT NULL,
    ordem     INTEGER DEFAULT 0,
    categoria TEXT,
    sugestao  TEXT
  )`,

  `CREATE TABLE IF NOT EXISTS mz_status (
    id           SERIAL PRIMARY KEY,
    atividade_id INTEGER NOT NULL REFERENCES mz_atividades(id) ON DELETE CASCADE,
    role_id      INTEGER NOT NULL REFERENCES mz_roles(id) ON DELETE CASCADE,
    status       TEXT NOT NULL,
    UNIQUE(atividade_id, role_id)
  )`,

  `CREATE TABLE IF NOT EXISTS mz_cargos (
    id              SERIAL PRIMARY KEY,
    origem_id       INTEGER UNIQUE,
    cargo           TEXT NOT NULL,
    area            TEXT DEFAULT '',
    gestor          TEXT DEFAULT '',
    perfil          TEXT DEFAULT '',
    graduacoes      JSONB DEFAULT '[]',
    descricao       TEXT DEFAULT '',
    funcoes         JSONB DEFAULT '[]',
    formacao        TEXT DEFAULT '',
    tecnicas        JSONB DEFAULT '[]',
    comportamentais JSONB DEFAULT '[]',
    atitudes        JSONB DEFAULT '[]'
  )`,

  `CREATE TABLE IF NOT EXISTS mz_incentivo_config (
    id          SERIAL PRIMARY KEY,
    abs_green   INTEGER DEFAULT 30,
    abs_yellow  INTEGER DEFAULT 15,
    abs_red     INTEGER DEFAULT 0,
    perf_green  INTEGER DEFAULT 40,
    perf_yellow INTEGER DEFAULT 20,
    perf_red    INTEGER DEFAULT 0,
    comp_green  INTEGER DEFAULT 30,
    comp_yellow INTEGER DEFAULT 15,
    comp_red    INTEGER DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS mz_carreira_config (
    id     SERIAL PRIMARY KEY,
    ladder JSONB DEFAULT '{}'
  )`,

  // ── Absenteísmo nativo (espelho de ponto InPonto) ──────────────────────
  `CREATE TABLE IF NOT EXISTS abs_colaboradores (
    id         SERIAL PRIMARY KEY,
    nome       TEXT NOT NULL,
    empresa    TEXT DEFAULT '',
    cnpj       TEXT DEFAULT '',
    setor      TEXT DEFAULT '',
    horario    TEXT DEFAULT '',
    matricula  TEXT DEFAULT '',
    pis        TEXT DEFAULT '',
    cpf        TEXT UNIQUE,
    admissao   TEXT DEFAULT '',
    ativo      BOOLEAN DEFAULT true,
    saldo_final_min INTEGER,
    criado_em  TIMESTAMPTZ DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS abs_uploads (
    id                   SERIAL PRIMARY KEY,
    arquivo_nome         TEXT DEFAULT '',
    enviado_por          TEXT DEFAULT '',
    enviado_em           TIMESTAMPTZ DEFAULT NOW(),
    periodo_inicio       TEXT,
    periodo_fim          TEXT,
    total_colaboradores  INTEGER DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS abs_registros_diarios (
    id                   SERIAL PRIMARY KEY,
    upload_id            INTEGER REFERENCES abs_uploads(id) ON DELETE SET NULL,
    colaborador_id        INTEGER NOT NULL REFERENCES abs_colaboradores(id) ON DELETE CASCADE,
    data                 TEXT NOT NULL,
    dia_semana           TEXT DEFAULT '',
    status               TEXT DEFAULT '',
    registros            JSONB DEFAULT '[]',
    entrada_hora         TEXT,
    entrada_atraso_min   INTEGER,
    almoco_retorno_hora  TEXT,
    almoco_atraso_min    INTEGER,
    pausa_retorno_hora   TEXT,
    pausa_atraso_min     INTEGER,
    banco_horas_min      INTEGER,
    UNIQUE(colaborador_id, data)
  )`,

  `CREATE TABLE IF NOT EXISTS abs_horarios_esperados (
    id             SERIAL PRIMARY KEY,
    horario        TEXT NOT NULL,
    padrao         INTEGER NOT NULL,
    indice         INTEGER NOT NULL,
    hora_esperada  TEXT NOT NULL,
    origem         TEXT DEFAULT 'inferido',
    atualizado_em  TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(horario, padrao, indice)
  )`,

  // Permissões granulares (V12) — camada ADITIVA sobre o perfil/perfis_acesso
  // já existente (nunca substitui): sem linha aqui, o acesso é exatamente o
  // que o perfil já dava antes; uma linha com concedida=false REVOGA uma ação
  // específica pra aquele usuário, mesmo que o perfil dele normalmente
  // permitisse. Ver lib/permissoes.js.
  `CREATE TABLE IF NOT EXISTS permissoes_usuario (
    id             SERIAL PRIMARY KEY,
    usuario_id     INTEGER NOT NULL REFERENCES usuarios(id),
    acao           TEXT NOT NULL,
    concedida      BOOLEAN NOT NULL DEFAULT true,
    concedido_por  TEXT DEFAULT '',
    concedido_em   TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(usuario_id, acao)
  )`,

  // Sessões de trabalho do checkout (uma por abertura/pausa/conclusão). Antes só era criada pela "auto-migração" de
  // routes/checkout.ts ao carregar o arquivo — o que falhava num banco NOVO (a tabela checkout ainda não existia).
  `CREATE TABLE IF NOT EXISTS checkout_sessoes (
    id           SERIAL PRIMARY KEY,
    checkout_id  INTEGER NOT NULL,
    operador_nome TEXT NOT NULL DEFAULT '',
    hora_inicio  TEXT NOT NULL DEFAULT '',
    hora_fim     TEXT NOT NULL DEFAULT '',
    data_sessao  TEXT NOT NULL DEFAULT '',
    tempo_min    INTEGER NOT NULL DEFAULT 0,
    acao         TEXT NOT NULL DEFAULT ''
  )`,
];

export const INDEXES: string[] = [
  'CREATE INDEX IF NOT EXISTS idx_pedidos_sep         ON pedidos(separador_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_pedidos_num         ON pedidos(numero_pedido)',
  'CREATE INDEX IF NOT EXISTS idx_pedidos_data_status ON pedidos(data_pedido, status)',
  'CREATE INDEX IF NOT EXISTS idx_pedidos_status_sep  ON pedidos(status, separador_id)',
  'CREATE INDEX IF NOT EXISTS idx_itens_pedido        ON itens_pedido(pedido_id)',
  'CREATE INDEX IF NOT EXISTS idx_avisos_status       ON avisos_repositor(status)',
  'CREATE INDEX IF NOT EXISTS idx_avisos_data         ON avisos_repositor(data_aviso)',
  'CREATE INDEX IF NOT EXISTS idx_avisos_data_status  ON avisos_repositor(data_aviso, status)',
  'CREATE INDEX IF NOT EXISTS idx_avisos_codigo       ON avisos_repositor(codigo)',
  'CREATE INDEX IF NOT EXISTS idx_checkout_data       ON checkout(data_checkout)',
  'CREATE INDEX IF NOT EXISTS idx_checkout_caixa      ON checkout(numero_caixa)',
  'CREATE INDEX IF NOT EXISTS idx_usuarios_login      ON usuarios(login)',
  'CREATE INDEX IF NOT EXISTS idx_auditoria_data      ON auditoria(data)',
  'CREATE INDEX IF NOT EXISTS idx_auditoria_usuario   ON auditoria(usuario_login)',
  'CREATE INDEX IF NOT EXISTS idx_sessoes_data        ON sessoes_trabalho(data)',
  'CREATE INDEX IF NOT EXISTS idx_sessoes_usuario     ON sessoes_trabalho(usuario_id)',
  'CREATE INDEX IF NOT EXISTS idx_sessoes_perfil      ON sessoes_trabalho(perfil, data)',
  'CREATE INDEX IF NOT EXISTS idx_em_lotes_data       ON entrada_manual_lotes(data_entrada)',
  'CREATE INDEX IF NOT EXISTS idx_em_itens_lote       ON entrada_manual_itens(lote_id)',
  'CREATE INDEX IF NOT EXISTS idx_em_itens_codigo     ON entrada_manual_itens(codigo)',
  'CREATE INDEX IF NOT EXISTS idx_em_itens_status     ON entrada_manual_itens(status)',
  'CREATE INDEX IF NOT EXISTS idx_colmeias_codigo     ON colmeias(codigo)',
  'CREATE INDEX IF NOT EXISTS idx_colmeias_status      ON colmeias(status)',
  'CREATE INDEX IF NOT EXISTS idx_colmeias_abast_colm  ON colmeias_abastecimentos(colmeia_id)',
  'CREATE INDEX IF NOT EXISTS idx_produtos_codigo     ON produtos(codigo)',
  'CREATE INDEX IF NOT EXISTS idx_produtos_barras     ON produtos(codigo_barras)',
  'CREATE INDEX IF NOT EXISTS idx_inv_sessoes_status  ON inventario_sessoes(status)',
  'CREATE INDEX IF NOT EXISTS idx_inv_itens_sessao    ON inventario_itens(sessao_id)',
  'CREATE INDEX IF NOT EXISTS idx_inv_itens_codigo    ON inventario_itens(codigo)',
  'CREATE INDEX IF NOT EXISTS idx_fat_data            ON faturamento_pedidos(data_fat)',
  'CREATE INDEX IF NOT EXISTS idx_fat_turno           ON faturamento_pedidos(turno)',
  'CREATE INDEX IF NOT EXISTS idx_fat_usuario         ON faturamento_pedidos(usuario)',
  'CREATE INDEX IF NOT EXISTS idx_fat_data_turno      ON faturamento_pedidos(data_fat, turno)',
  'CREATE INDEX IF NOT EXISTS idx_checklist_caixas_num ON checklist_caixas(numero, criado_em)',
  'CREATE INDEX IF NOT EXISTS idx_mz_banco_horas_colab ON mz_banco_horas(colaborador_id)',
  'CREATE INDEX IF NOT EXISTS idx_mz_ferias_colab      ON mz_ferias(colaborador_id)',
  'CREATE INDEX IF NOT EXISTS idx_mz_classif_colab     ON mz_classificacoes(colaborador_id)',
  'CREATE INDEX IF NOT EXISTS idx_mz_ausencias_colab   ON mz_ausencias(colaborador_id)',
  'CREATE INDEX IF NOT EXISTS idx_mz_feedbacks_colab   ON mz_feedbacks(colaborador_id)',
  'CREATE INDEX IF NOT EXISTS idx_mz_roles_area        ON mz_roles(area_id)',
  'CREATE INDEX IF NOT EXISTS idx_mz_atividades_area   ON mz_atividades(area_id)',
  'CREATE INDEX IF NOT EXISTS idx_mz_status_atividade  ON mz_status(atividade_id)',
  'CREATE INDEX IF NOT EXISTS idx_abs_colab_cpf        ON abs_colaboradores(cpf)',
  'CREATE INDEX IF NOT EXISTS idx_abs_reg_colab        ON abs_registros_diarios(colaborador_id)',
  'CREATE INDEX IF NOT EXISTS idx_abs_reg_data         ON abs_registros_diarios(data)',
  'CREATE INDEX IF NOT EXISTS idx_abs_reg_upload       ON abs_registros_diarios(upload_id)',
  'CREATE INDEX IF NOT EXISTS idx_permissoes_usuario   ON permissoes_usuario(usuario_id)',
];

