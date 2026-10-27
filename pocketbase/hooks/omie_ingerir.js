// F2 — hook de leitura do Omie (SPEC-F2-01 v5)
// POST /backend/v1/omie/ingerir   body: { recurso: 'os'|'contaspagar', payload: {...} }
// Recebe o payload CRU de uma resposta da API Omie (ListarOS / ListarContasPagar),
// classifica o vínculo e grava no modelo canônico. NÃO chama a API Omie:
// a chamada HTTP é do coletor (server-side, com app_key/app_secret em secret).
// Acesso: operador/admin. Cada execução deixa trilha em execucoes_omie.
//
// Regras da v5 (núcleo replicado de work/fortimber-domain/omie.ts + ingestao.ts):
//  - OS: vínculo por convenção (cNumContrato) → associado (mapa) → sem_vinculo
//  - despesa: projeto (>0) → código de integração → NUNCA texto livre
//  - 0 e negativo NÃO são IDs válidos (a API Omie manda 0 quando não informado)
//  - nada é adivinhado; tudo que não tem vínculo vira divergência

const TAMANHO_OS = 60

function normalizarCodigo(v) {
  return String(v === null || v === undefined ? '' : v)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function dataOmieParaISO(v) {
  if (v === null || v === undefined || v === '') return null
  const s = String(v).trim()
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s)
  let iso = null
  if (br) iso = br[3] + '-' + br[2] + '-' + br[1]
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) iso = s
  if (!iso) return null
  const d = new Date(iso + 'T00:00:00Z')
  if (isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 10) === iso ? iso : null
}

function simNao(v) {
  return (
    String(v === null || v === undefined ? '' : v)
      .trim()
      .toUpperCase() === 'S'
  )
}

function numeroOmie(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return isFinite(n) ? n : null
}

// Zero e negativo = ausente (armadilha real da API: manda 0 quando não informado)
function idValido(v) {
  const n = numeroOmie(v)
  return n !== null && n > 0 ? n : null
}

function statusDespesaOmie(v) {
  const s = String(v === null || v === undefined ? '' : v)
    .trim()
    .toUpperCase()
  if (s === 'PAGO' || s === 'LIQUIDADO' || s === 'RECEBIDO') return 'pago'
  if (s === 'PAGTO_PARCIAL') return 'parcial'
  if (s === 'CANCELADO') return 'cancelado'
  if (s === 'ATRASADO') return 'atrasado'
  return 'emaberto'
}

function vincularOS(os, contratosConhecidos, associacoes) {
  const porConvencao = os.cNumContrato ? normalizarCodigo(os.cNumContrato) : ''
  if (porConvencao && contratosConhecidos.indexOf(porConvencao) >= 0) {
    return { estado: 'convencao', codigoContrato: porConvencao, requerRevisaoHumana: false }
  }
  if (os.cCodIntOS && associacoes[os.cCodIntOS]) {
    return {
      estado: 'associado',
      codigoContrato: associacoes[os.cCodIntOS],
      motivo: 'associação confirmada manualmente',
      requerRevisaoHumana: false,
    }
  }
  return {
    estado: 'sem_vinculo',
    codigoContrato: null,
    motivo: os.cNumContrato
      ? 'cNumContrato "' + os.cNumContrato + '" não corresponde a contrato conhecido'
      : 'OS criada sem a convenção de cNumContrato',
    requerRevisaoHumana: true,
  }
}

function vincularDespesa(d, projetos) {
  const idProjeto = idValido(d.codigo_projeto)
  if (idProjeto !== null) {
    for (const p of projetos) {
      if (p.codigo === idProjeto) return { origem: 'projeto', notaFiscalId: p.notaFiscalId }
    }
    return {
      origem: 'texto_nao_confiavel',
      notaFiscalId: null,
      motivo: 'projeto ' + idProjeto + ' não corresponde a NF conhecida',
    }
  }
  const integ = d.codigo_lancamento_integracao || ''
  const m = /^NF-([^/]+)\/CTR-([^/]+)/.exec(integ)
  if (m) {
    for (const p of projetos) {
      if (p.codInt.indexOf('NF-' + m[1]) >= 0)
        return { origem: 'integracao', notaFiscalId: p.notaFiscalId }
    }
  }
  return {
    origem: 'texto_nao_confiavel',
    notaFiscalId: null,
    motivo: 'sem projeto e sem código de integração — apenas texto livre na observação',
  }
}

// ---------------------------------------------------------------------------

routerAdd(
  'POST',
  '/backend/v1/omie/ingerir',
  (e) => {
    // F2: papel operador/admin (mesma matriz da F1-T06)
    const auth = e.auth
    if (!auth) return e.forbiddenError('Autenticação obrigatória.')
    const role = auth.getString('role')
    if (role !== 'operador' && role !== 'admin') {
      $app.logger().warn('acesso negado: ingestão Omie', 'ator', auth.id, 'papel', role)
      return e.forbiddenError('Acesso restrito a operadores autorizados.')
    }

    const body = e.requestInfo().body || {}
    const recurso = String(body.recurso || '')
    const payload = body.payload || null
    if (!payload) return e.badRequestError('payload obrigatório')
    if (recurso !== 'os' && recurso !== 'contaspagar')
      return e.badRequestError("recurso deve ser 'os' ou 'contaspagar'")

    const inicio = new DateTime().string()
    const execCol = $app.findCollectionByNameOrId('execucoes_omie')
    const exec = new Record(execCol)
    exec.set('metodo', recurso === 'os' ? 'ListarOS' : 'ListarContasPagar')
    exec.set('endpoint', recurso === 'os' ? '/servicos/os/' : '/financas/contapagar/')
    exec.set('direcao', 'leitura')
    exec.set('iniciado_em', inicio)
    exec.set('resultado', 'ok')

    // projetos conhecidos (espelho) para classificar despesas
    const projetos = []
    let ordem = $app.findRecordsByFilter('projetos_omie', '', '', 500, 0)
    for (const p of ordem)
      projetos.push({
        codigo: p.getInt('codigo'),
        codInt: p.getString('cod_int'),
        notaFiscalId: p.getString('nota_fiscal_id'),
      })

    let lidos = 0
    let aceitos = 0
    let rejeitados = 0
    let divergencias = 0
    const erros = []

    try {
      if (recurso === 'os') {
        const contratosConhecidos = []
        const cs = $app.findRecordsByFilter('contratos', '', '', 500, 0)
        for (const c of cs) contratosConhecidos.push(normalizarCodigo(c.getString('codigo')))

        const associacoes = {}
        const nfCol = $app.findCollectionByNameOrId('notas_fiscais')
        const lista = payload.os_cadastro || []
        lidos = lista.length

        for (const bruta of lista) {
          const cab = bruta.Cabecalho || {}
          const inf = bruta.InformacoesAdicionais || {}
          const osId = idValido(cab.nCodOS)
          const numOS = String(cab.cNumOS || '')
          const cCodInt = String(cab.cCodIntOS || '')

          const v = vincularOS(
            {
              cNumContrato: inf.cNumContrato === undefined ? null : inf.cNumContrato,
              cCodIntOS: cCodInt,
              cNumOS: numOS,
            },
            contratosConhecidos,
            associacoes,
          )

          // upsert por os_omie (identidade real da linha na ingestão)
          let rec = null
          if (osId !== null) {
            try {
              rec = $app.findFirstRecordByData('notas_fiscais', 'os_omie', osId)
            } catch (_) {
              rec = null
            }
          }
          if (!rec) rec = new Record(nfCol)

          if (osId !== null) rec.set('os_omie', osId)
          rec.set('numero_os', numOS || String(osId || ''))
          rec.set('codigo_integracao_os', cCodInt)
          rec.set('valor', numeroOmie(cab.nValorTotal))
          rec.set('data_emissao', dataOmieParaISO(cab.dDtFat))
          rec.set('status', simNao(cab.cFaturada) ? 'emitida' : 'pendente')
          rec.set('projeto_omie', idValido(inf.nCodProj))
          rec.set('vinculo_os', v.estado)
          rec.set('motivo_vinculo', v.motivo || '')

          if (v.codigoContrato) {
            const contrato = $app.findFirstRecordByFilter('contratos', 'codigo = {:c}', {
              c: v.codigoContrato,
            })
            rec.set('contrato_id', contrato.id)
          }

          $app.save(rec)
          aceitos++

          if (v.requerRevisaoHumana) {
            const dvCol = $app.findCollectionByNameOrId('divergencias')
            const dv = new Record(dvCol)
            dv.set('origem', 'os_sem_contrato')
            dv.set('referencia', cCodInt || numOS || String(osId))
            dv.set(
              'descricao',
              'OS ' +
                (numOS || osId) +
                ' sem vínculo com contrato: ' +
                (v.motivo || 'motivo não informado'),
            )
            dv.set('estado', 'aberta')
            dv.set('valor_envolvido', numeroOmie(cab.nValorTotal))
            $app.save(dv)
            divergencias++
          }
        }
      } else {
        const lista = payload.conta_pagar_cadastro || []
        lidos = lista.length
        const despCol = $app.findCollectionByNameOrId('despesas')
        const nfCol = $app.findCollectionByNameOrId('notas_fiscais')

        for (const bruta of lista) {
          const omieId = idValido(bruta.codigo_lancamento_omie)
          const integ = String(bruta.codigo_lancamento_integracao || '')
          const v = vincularDespesa(
            { codigo_projeto: bruta.codigo_projeto, codigo_lancamento_integracao: integ },
            projetos,
          )

          let rec = null
          if (omieId !== null) {
            try {
              rec = $app.findFirstRecordByData('despesas', 'codigo_lancamento_omie', omieId)
            } catch (_) {
              rec = null
            }
          }
          if (!rec) rec = new Record(despCol)

          if (omieId !== null) rec.set('codigo_lancamento_omie', omieId)
          rec.set('codigo_lancamento_integracao', integ)
          rec.set('valor', numeroOmie(bruta.valor_documento))
          rec.set('vencimento', dataOmieParaISO(bruta.data_vencimento))
          rec.set('data_pagamento', dataOmieParaISO(bruta.data_pagamento))
          rec.set('status', statusDespesaOmie(bruta.status_titulo))
          rec.set('fornecedor_omie', idValido(bruta.codigo_cliente_fornecedor))
          rec.set('categoria_omie', String(bruta.codigo_categoria || ''))
          rec.set('projeto_omie', idValido(bruta.codigo_projeto))
          rec.set('origem_vinculo', v.origem)
          rec.set('observacao_original', String(bruta.observacao || ''))

          if (v.notaFiscalId) {
            try {
              const nf = $app.findRecordById('notas_fiscais', v.notaFiscalId)
              rec.set('nota_fiscal_id', nf.id)
            } catch (_) {}
          }

          $app.save(rec)
          aceitos++

          if (!v.notaFiscalId) {
            const dvCol = $app.findCollectionByNameOrId('divergencias')
            const dv = new Record(dvCol)
            dv.set('origem', 'despesa_sem_nf')
            dv.set('referencia', integ || String(omieId || ''))
            dv.set(
              'descricao',
              'Despesa de ' +
                numeroOmie(bruta.valor_documento) +
                ' sem NF vinculada: ' +
                (v.motivo || 'sem vínculo') +
                (bruta.observacao
                  ? ' — observação: "' + String(bruta.observacao).slice(0, 120) + '"'
                  : ''),
            )
            dv.set('estado', 'aberta')
            dv.set('valor_envolvido', numeroOmie(bruta.valor_documento))
            $app.save(dv)
            divergencias++
          }
        }
      }
    } catch (err) {
      rejeitados = lidos - aceitos
      exec.set('mensagem_erro', String(err).slice(0, 500))
      exec.set('resultado', 'erro')
      $app.logger().error('omie: falha na ingestão', 'error', String(err))
    }

    exec.set('finalizado_em', new DateTime().string())
    exec.set('registros_lidos', lidos)
    exec.set('registros_aceitos', aceitos)
    exec.set('registros_rejeitados', rejeitados)
    $app.save(exec)

    return e.json(200, {
      ok: true,
      recurso: recurso,
      lidos: lidos,
      aceitos: aceitos,
      rejeitados: rejeitados,
      divergencias: divergencias,
      execucao_id: exec.id,
    })
  },
  $apis.requireAuth(),
)
