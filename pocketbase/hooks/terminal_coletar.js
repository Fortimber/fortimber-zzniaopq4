// F2 — COLETOR DO TERMINAL (Santos Brasil / Tecon Santos)
//
// POST /backend/v1/terminal/coletar
// Body: { dias?: number, containers?: ['ABCD1234567', ...] }
//
// O QUE ESTE HOOK FAZ: autentica na API do Integra Aqui, consulta os contêineres
// e grava/atualiza `embarques`. Ele NÃO decide etapa por conta própria — lê os
// eventos pelo vocabulário explícito de `embarque.ts` (113 provas) e o que não
// reconhece vai para `nao_reconhecidos` com o texto original.
//
// POR QUE A API DO TERMINAL É DIFERENTE DO OMIE
//
// O Omie tem contrato de resposta estável. O Swagger da Santos Brasil NÃO
// declara o schema dos 200 (nenhum `content` nos responses). Então o formato do
// payload é DESCONHECIDO até termos credencial e uma chamada real. Por isso:
//
//  - o leitor é DEFENSIVO: procura os campos por nome provável, aceita string
//    ou objeto, e quando não acha mantém o texto cru em `eventos_brutos`;
//  - quando não há credencial, a resposta é `semCredencial: true` — NUNCA
//    "zero embarques". Confundir os dois faria alguém concluir que não há carga
//    no terminal quando o conector está simplesmente desligado;
//  - credencial recusada (401) vira falha explícita, igual ao Omie.
//
// CREDENCIAIS: $secrets SANTOBRASIL_USUARIO / SANTOBRASIL_SENHA /
// SANTOBRASIL_UNIDADE (TECON_SANTOS, LOGISTICA, IMBITUBA, VILADOCONDE, TEV, K10).
routerAdd(
  'POST',
  '/backend/v1/terminal/coletar',
  (e) => {
    const auth = e.auth
    const role = auth ? auth.getString('role') : ''
    if (role !== 'operador' && role !== 'admin') {
      if (auth) $app.logger().warn('terminal: acesso negado', 'ator', auth.id, 'papel', role)
      return e.forbiddenError('Acesso restrito a operadores autorizados.')
    }

    const body = e.requestInfo().body || {}
    const usuario = $secrets.get('SANTOBRASIL_USUARIO') || ''
    const senha = $secrets.get('SANTOBRASIL_SENHA') || ''
    const unidade = ($secrets.get('SANTOBRASIL_UNIDADE') || 'TECON_SANTOS').trim()

    const BASE = 'https://integraaquiapi.santosbrasil.com.br'
    const UNIDADES = ['TECON_SANTOS', 'LOGISTICA', 'IMBITUBA', 'VILADOCONDE', 'TEV', 'K10']

    const agora = () => new Date().toISOString().replace('T', ' ')

    // ---------- registra a execução ANTES de qualquer coisa dar errado ----------
    // A execução é a prova de que o coletor rodou. Criar só no fim faria a maior
    // parte das falhas (sem credencial, credencial recusada) virar silêncio.
    const abrirExecucao = (semCredencial) => {
      try {
        const r = new Record($app.findCollectionByNameOrId('execucoes_terminal'))
        r.set('terminal', 'santos_brasil')
        r.set('unidade', unidade)
        r.set('iniciado_em', agora())
        r.set('resultado', 'erro')
        r.set('sem_credencial', !!semCredencial)
        $app.save(r)
        return r
      } catch (err) {
        return null
      }
    }

    const fecharExecucao = (rec, campos) => {
      if (!rec) return
      try {
        for (const k in campos) rec.set(k, campos[k])
        rec.set('terminado_em', agora())
        $app.save(rec)
      } catch (err) {
        $app.logger().warn('terminal: falha ao fechar execução', 'erro', String(err))
      }
    }

    // ---------- sem credencial ≠ zero registros ----------
    if (!usuario || !senha) {
      const rec = abrirExecucao(true)
      fecharExecucao(rec, {
        resultado: 'bloqueado',
        erro: 'credenciais ausentes',
        acao: 'configure SANTOBRASIL_USUARIO, SANTOBRASIL_SENHA e SANTOBRASIL_UNIDADE',
      })
      return e.json(200, {
        ok: false,
        semCredencial: true,
        acoes: [
          'credenciais do Integra Aqui não configuradas — configure os secrets SANTOBRASIL_USUARIO, SANTOBRASIL_SENHA e SANTOBRASIL_UNIDADE',
        ],
        executado: false,
        embarques: { criados: 0, atualizados: 0 },
        naoReconhecidos: [],
      })
    }

    if (UNIDADES.indexOf(unidade) < 0) {
      const rec = abrirExecucao(false)
      fecharExecucao(rec, {
        resultado: 'erro',
        erro: 'unidade inválida: ' + unidade,
        acao: 'use uma de: ' + UNIDADES.join(', '),
      })
      return e.json(400, {
        ok: false,
        erro: 'unidade inválida',
        unidadesValidas: UNIDADES,
        acao: 'a API recusa qualquer unidade fora desta lista',
      })
    }

    const execucao = abrirExecucao(false)

    // ---------- 1. autenticar ----------
    let token = ''
    let statusAuth = 0
    let corpoAuth = null
    try {
      const res = $http.send({
        url: BASE + '/autenticar',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: usuario, senha: senha, unidade: unidade }),
        timeout: 60,
      })
      statusAuth = res.statusCode
      try {
        corpoAuth =
          res.json !== undefined && res.json !== null
            ? res.json
            : JSON.parse(String(res.body || '{}'))
      } catch (parseErr) {
        corpoAuth = { texto: String(res.body || '').slice(0, 300) }
      }
    } catch (err) {
      fecharExecucao(execucao, {
        resultado: 'erro',
        erro: 'falha de transporte ao autenticar: ' + String(err).slice(0, 200),
        acao: 'verifique a rede do pod e tente novamente',
      })
      return e.json(502, { ok: false, erro: 'falha de transporte ao autenticar no terminal' })
    }

    // o token vem como string pura ou dentro de um objeto — não sei qual até
    // a primeira chamada real, então aceito as duas formas
    if (typeof corpoAuth === 'string') token = corpoAuth.trim()
    else if (corpoAuth && typeof corpoAuth === 'object') {
      token =
        corpoAuth.token ||
        corpoAuth.access_token ||
        corpoAuth.jwt ||
        corpoAuth.Token ||
        corpoAuth.Authorization ||
        ''
      token = String(token)
        .replace(/^Bearer\s+/i, '')
        .trim()
    }

    if (statusAuth === 401 || statusAuth === 403) {
      fecharExecucao(execucao, {
        resultado: 'erro',
        erro: 'credencial recusada pelo terminal (HTTP ' + statusAuth + ')',
        acao: 'confira usuário e senha do Portal do Cliente; a unidade precisa bater com a da conta',
      })
      return e.json(200, {
        ok: false,
        credencialRecusada: true,
        acoes: ['o terminal recusou a credencial — a coleta NÃO aconteceu (não é zero registros)'],
      })
    }
    if (statusAuth < 200 || statusAuth >= 300 || !token) {
      fecharExecucao(execucao, {
        resultado: 'erro',
        erro: 'autenticação sem token (HTTP ' + statusAuth + ')',
        acao: 'o formato de resposta pode ter mudado — confira /autenticar no Swagger',
      })
      return e.json(200, {
        ok: false,
        erro: 'autenticação não devolveu token',
        statusAuth: statusAuth,
        acoes: ['sem token não há como consultar; registre o formato novo do /autenticar'],
      })
    }

    // ---------- 2. consultar os contêineres ----------
    const containersPedidos = Array.isArray(body.containers)
      ? body.containers
          .map((c) =>
            String(c)
              .toUpperCase()
              .replace(/[\s\-_.]/g, ''),
          )
          .filter((c) => c)
      : []

    // quando não dizem quais, olhamos os contratos que estão na fase de porto
    // (faturados, com contêiner informado) — é o universo que importa
    let alvos = containersPedidos
    if (alvos.length === 0) {
      const candidatos = $app.findRecordsByFilter(
        'contratos',
        'container != "" && cancelado_em = ""',
        '-updated',
        200,
        0,
      )
      alvos = candidatos
        .map((c) =>
          String(c.getString('container') || '')
            .toUpperCase()
            .replace(/[\s\-_.]/g, ''),
        )
        .filter((c, i, arr) => c && arr.indexOf(c) === i)
    }

    const AUTH = { Authorization: token, 'Content-Type': 'application/json' }

    // leitor defensivo: procura a descrição e a data por vários nomes
    const acharTexto = (obj, nomes) => {
      for (const n of nomes) {
        if (obj && obj[n] != null && String(obj[n]).trim() !== '') return String(obj[n])
      }
      return null
    }

    const normalizarEventos = (corpo) => {
      if (!corpo) return []
      let lista = corpo
      if (!Array.isArray(corpo)) {
        // pode vir embrulhado: { eventos: [] }, { data: [] }, { movements: [] }
        const chaves = ['eventos', 'data', 'movements', 'movimentacoes', 'lista', 'items']
        lista = null
        for (const k of chaves) {
          if (Array.isArray(corpo[k])) {
            lista = corpo[k]
            break
          }
        }
        // ou o próprio objeto É o evento único
        if (!lista) lista = [corpo]
      }
      if (!Array.isArray(lista)) return []

      const saida = []
      for (const item of lista) {
        if (!item || typeof item !== 'object') continue
        const descricao =
          acharTexto(item, [
            'descricao',
            'descricaoMovimento',
            'movimento',
            'evento',
            'status',
            'situacao',
            'tipoMovimento',
            'description',
          ]) || JSON.stringify(item).slice(0, 200)
        const data = acharTexto(item, [
          'data',
          'dataMovimento',
          'dataHora',
          'dataEvento',
          'dtMovimento',
          'date',
          'created',
        ])
        const container = acharTexto(item, [
          'numeroConteiner',
          'container',
          'numeroContainer',
          'containerNumber',
        ])
        saida.push({ descricao: descricao, data: data, container: container })
      }
      return saida
    }

    // vocabulário de etapa (espelha etapaDoEventoTerminal/embarque.ts)
    const PALAVRAS = [
      {
        etapa: 'navio_no_destino',
        p: [
          'chegada ao destino',
          'chegou ao destino',
          'discharged',
          'descarga',
          'desembarque',
          'unloaded',
        ],
      },
      {
        etapa: 'em_transito',
        p: ['embarcado', 'embarque', 'loaded', 'on board', 'partida', 'departed', 'sailed'],
      },
      {
        etapa: 'container_no_porto',
        p: [
          'recebido',
          'entrada',
          'gate in',
          'posicionado',
          'positioned',
          'no terminal',
          'armazenagem',
          'empilhado',
        ],
      },
      { etapa: 'aguardando_container', p: ['booking', 'reserva', 'vazio', 'empty', 'programado'] },
    ]
    const ORDEM = [
      'aguardando_booking',
      'aguardando_container',
      'container_no_porto',
      'em_transito',
      'navio_no_destino',
    ]

    const etapaDe = (descricao) => {
      const t = String(descricao || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
      if (!t) return null
      for (const grupo of PALAVRAS) {
        for (const p of grupo.p) {
          if (t.indexOf(p) >= 0) return grupo.etapa
        }
      }
      return null
    }

    const relatorio = {
      containersConsultados: 0,
      containersEncontrados: 0,
      containersCasados: 0,
      criados: 0,
      atualizados: 0,
      eventosLidos: 0,
      naoReconhecidos: [],
      falhas: [],
    }

    for (const container of alvos) {
      relatorio.containersConsultados++

      let eventos = []
      let falhou = false
      try {
        const res = $http.send({
          url: BASE + '/consultas/consultaConteiner',
          method: 'POST',
          headers: AUTH,
          body: JSON.stringify({ numeroConteiner: container, tpContainer: 'EXPORTACAO' }),
          timeout: 90,
        })
        if (res.statusCode === 401 || res.statusCode === 403) {
          fecharExecucao(execucao, {
            resultado: 'erro',
            erro: 'token recusado na consulta de contêiner (HTTP ' + res.statusCode + ')',
            acao: 'o token pode expirar rápido; rode de novo ou confira o esquema de auth no Swagger',
          })
          return e.json(200, {
            ok: false,
            credencialRecusada: true,
            acoes: ['o terminal recusou o token na consulta — a coleta parou em ' + container],
            parcial: relatorio,
          })
        }
        let corpo = null
        try {
          corpo =
            res.json !== undefined && res.json !== null
              ? res.json
              : JSON.parse(String(res.body || '{}'))
        } catch (parseErr) {
          corpo = null
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          eventos = normalizarEventos(corpo)
        } else if (res.statusCode === 404) {
          // contêiner não encontrado NÃO é falha do coletor — é ausência
          relatorio.falhas.push({ container: container, motivo: 'não encontrado no terminal' })
        } else {
          relatorio.falhas.push({ container: container, motivo: 'HTTP ' + res.statusCode })
        }
      } catch (err) {
        falhou = true
        relatorio.falhas.push({
          container: container,
          motivo: 'transporte: ' + String(err).slice(0, 120),
        })
      }
      if (falhou) continue

      if (eventos.length === 0) continue
      relatorio.containersEncontrados++
      relatorio.eventosLidos += eventos.length

      // ---- consolida: a etapa MAIS AVANÇADA vence (não a mais recente) ----
      let etapaFinal = 'aguardando_booking'
      let dataPorto = null
      let dataEmbarque = null
      let dataChegada = null
      const datasPorEtapa = {}

      for (const ev of eventos) {
        const etapa = etapaDe(ev.descricao)
        if (!etapa) {
          relatorio.naoReconhecidos.push({
            container: container,
            descricao: String(ev.descricao).slice(0, 200),
            data: ev.data,
          })
          continue
        }
        if (ORDEM.indexOf(etapa) > ORDEM.indexOf(etapaFinal)) etapaFinal = etapa
        const t = ev.data ? Date.parse(ev.data) : NaN
        if (isFinite(t)) {
          const iso = new Date(t).toISOString()
          if (!datasPorEtapa[etapa] || iso < datasPorEtapa[etapa]) datasPorEtapa[etapa] = iso
        }
      }

      if (datasPorEtapa.container_no_porto) dataPorto = datasPorEtapa.container_no_porto
      if (datasPorEtapa.em_transito) dataEmbarque = datasPorEtapa.em_transito
      if (datasPorEtapa.navio_no_destino) dataChegada = datasPorEtapa.navio_no_destino

      // ---- casa com os contratos que citam este contêiner ----
      let casados = []
      try {
        casados = $app.findRecordsByFilter(
          'contratos',
          'container ~ "' + container + '"',
          '',
          50,
          0,
        )
      } catch (err) {
        casados = []
      }
      if (casados.length === 0) {
        relatorio.falhas.push({
          container: container,
          motivo: 'nenhum contrato cita este contêiner',
        })
        continue
      }
      relatorio.containersCasados++

      for (const contrato of casados) {
        const existentes = $app.findRecordsByFilter(
          'embarques',
          'contrato_id = "' + contrato.id + '" && container = "' + container + '"',
          '',
          1,
          0,
        )

        try {
          let emb = existentes.length > 0 ? existentes[0] : null
          if (!emb) {
            emb = new Record($app.findCollectionByNameOrId('embarques'))
            emb.set('contrato_id', contrato.id)
            emb.set('container', container)
            emb.set('tipo', 'EXPORTACAO')
            relatorio.criados++
          } else {
            relatorio.atualizados++
          }

          // o que o terminal disse só SOBRESCREVE campo vazio ou vem de fonte
          // melhor. Um dado digitado por humano não é apagado por um evento
          // que chegou sem data.
          if (dataPorto) emb.set('data_container_porto', dataPorto)
          if (dataEmbarque) emb.set('data_embarque', dataEmbarque)
          if (dataChegada) emb.set('data_chegada_destino', dataChegada)
          emb.set('etapa', etapaFinal)
          emb.set('fonte', 'api_terminal')
          emb.set('fonte_em', agora())
          emb.set('eventos_brutos', JSON.stringify(eventos).slice(0, 190000))
          if (!emb.getString('booking')) emb.set('booking', contrato.getString('booking'))
          if (!emb.getString('bl_numero')) emb.set('bl_numero', contrato.getString('bl_numero'))
          if (!emb.getString('navio')) emb.set('navio', contrato.getString('navio'))
          if (!emb.getString('cia_maritima'))
            emb.set('cia_maritima', contrato.getString('cia_maritima'))
          $app.save(emb)

          // espelho no contrato (a tela atual lê de lá)
          let mudouContrato = false
          if (contrato.getString('embarque_principal_id') !== emb.id) {
            contrato.set('embarque_principal_id', emb.id)
            mudouContrato = true
          }
          if (dataEmbarque && !contrato.getString('data_embarque')) {
            contrato.set('data_embarque', dataEmbarque)
            mudouContrato = true
          }
          if (dataPorto && !contrato.getString('data_container_porto')) {
            contrato.set('data_container_porto', dataPorto)
            mudouContrato = true
          }
          if (dataChegada && !contrato.getString('data_chegada_destino')) {
            contrato.set('data_chegada_destino', dataChegada)
            mudouContrato = true
          }
          if (mudouContrato) $app.save(contrato)
        } catch (err) {
          relatorio.falhas.push({
            container: container,
            motivo:
              'falha ao gravar no contrato ' +
              contrato.getString('codigo') +
              ': ' +
              String(err).slice(0, 120),
          })
        }
      }
    }

    fecharExecucao(execucao, {
      resultado: relatorio.falhas.length > 0 ? 'erro' : 'ok',
      eventos_lidos: relatorio.eventosLidos,
      containers_encontrados: relatorio.containersEncontrados,
      containers_casados: relatorio.containersCasados,
      embarques_criados: relatorio.criados,
      embarques_atualizados: relatorio.atualizados,
      nao_reconhecidos: relatorio.naoReconhecidos.length,
      erro: relatorio.falhas.length > 0 ? JSON.stringify(relatorio.falhas).slice(0, 900) : '',
      acao:
        relatorio.falhas.length > 0
          ? 'confira os contêineres listados em erro; os que não têm contrato precisam ser cadastrados'
          : '',
    })

    return e.json(200, {
      ok: relatorio.falhas.length === 0,
      semCredencial: false,
      unidade: unidade,
      relatorio: relatorio,
      acoes:
        relatorio.naoReconhecidos.length > 0
          ? [
              relatorio.naoReconhecidos.length +
                ' evento(s) com vocabulário desconhecido — ajuste o dicionário de etapas',
            ]
          : [],
    })
  },
  $apis.requireAuth(),
)
