// F2 — hook de leitura do Omie (SPEC-F2-01 v5)
// POST /backend/v1/omie/ingerir
//   body: { recurso: 'os'|'contaspagar', payload: {...}, associacoes?: { cCodIntOS: codigoContrato } }
// Recebe o payload CRU de uma resposta da API Omie (ListarOS / ListarContasPagar),
// classifica o vínculo e grava no modelo canônico. NÃO chama a API Omie:
// a chamada HTTP é do coletor (server-side, com app_key/app_secret em secret).
// Acesso: operador/admin. Cada execução deixa trilha em execucoes_omie.
//
// REGRAS DA v5 (núcleo de work/fortimber-domain/omie.ts + ingestao.ts) —
// vínculo OS→contrato, em ordem, e NADA além disso:
//   1. cNumContrato (convenção de processo) que corresponda a contrato conhecido
//   2. cCodIntOS que siga a NOSSA convenção CTR-<codigo>-NF<seq> (OS criada por nós)
//   3. associação confirmada por humano (body.associacoes) ou já persistida
//   4. senão → sem_vinculo + fila de divergências
// Despesa→NF: projeto (>0) → código de integração → NUNCA texto livre.
// 0 e negativo NÃO são IDs válidos (a API Omie manda 0 quando não informado).
//
// NOTA TÉCNICA (PocketBase JSVM): callbacks rodam em pools de VM separados do
// escopo do arquivo — funções declaradas no topo NÃO existem em runtime. Por
// isso todo o núcleo é declarado DENTRO do corpo do handler.
routerAdd(
  'POST',
  '/backend/v1/omie/ingerir',
  (e) => {
    // ---- núcleo inline (obrigatório no JSVM) ----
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
    function numeroOmie(v) {
      if (v === null || v === undefined || v === '') return null
      const n = Number(v)
      return isFinite(n) ? n : null
    }
    // Zero e negativo = ausente (armadilha real: a API manda 0 quando não informado)
    function idValido(v) {
      const n = numeroOmie(v)
      return n !== null && n > 0 ? n : null
    }
    function simNao(v) {
      return (
        String(v === null || v === undefined ? '' : v)
          .trim()
          .toUpperCase() === 'S'
      )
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
    // Extrai o código do contrato de uma chave no formato CTR-<codigo>-NF<seq>.
    // É a NOSSA convenção (chaveIntegracaoOS), então a presença dela é prova
    // de que a OS nasceu do nosso lado — não é adivinhação.
    function contratoDaChave(chave, contratosConhecidos) {
      const m = /^CTR-(.+)-NF\d+$/.exec(String(chave || '').toUpperCase())
      if (!m) return null
      const codigo = normalizarCodigo(m[1])
      return contratosConhecidos.indexOf(codigo) >= 0 ? codigo : null
    }
    function vincularOS(cNumContrato, cCodIntOS, associacoes, contratosConhecidos) {
      // 1) convenção de processo
      const porConvencao = cNumContrato ? normalizarCodigo(cNumContrato) : ''
      if (porConvencao && contratosConhecidos.indexOf(porConvencao) >= 0) {
        return { estado: 'convencao', codigoContrato: porConvencao, motivo: '', revisao: false }
      }
      // 2) a própria chave de integração segue nossa convenção
      const porChave = contratoDaChave(cCodIntOS, contratosConhecidos)
      if (porChave) {
        return {
          estado: 'convencao',
          codigoContrato: porChave,
          motivo: 'chave de integração CTR-<contrato>-NF<seq>',
          revisao: false,
        }
      }
      // 3) associação confirmada por humano (ou já persistida)
      if (cCodIntOS && associacoes[cCodIntOS]) {
        return {
          estado: 'associado',
          codigoContrato: associacoes[cCodIntOS],
          motivo: 'associação confirmada manualmente',
          revisao: false,
        }
      }
      // 4) sem vínculo confiável — nunca palpite
      return {
        estado: 'sem_vinculo',
        codigoContrato: null,
        motivo: cNumContrato
          ? 'cNumContrato "' + cNumContrato + '" não corresponde a contrato conhecido'
          : 'OS criada sem a convenção de cNumContrato',
        revisao: true,
      }
    }
    function vincularDespesa(codigoProjeto, integ, projetos) {
      const idProjeto = idValido(codigoProjeto)
      if (idProjeto !== null) {
        for (const p of projetos) {
          if (p.codigo === idProjeto)
            return { origem: 'projeto', notaFiscalId: p.notaFiscalId, motivo: '' }
        }
        return {
          origem: 'texto_nao_confiavel',
          notaFiscalId: null,
          motivo: 'projeto ' + idProjeto + ' não corresponde a NF conhecida',
        }
      }
      const m = /^NF-([^/]+)\/CTR-([^/]+)/.exec(integ || '')
      if (m) {
        for (const p of projetos) {
          if (p.codInt.indexOf('NF-' + m[1]) >= 0)
            return { origem: 'integracao', notaFiscalId: p.notaFiscalId, motivo: '' }
        }
      }
      return {
        origem: 'texto_nao_confiavel',
        notaFiscalId: null,
        motivo: 'sem projeto e sem código de integração — apenas texto livre na observação',
      }
    }

    // ---- autorização (matriz F1-T06) ----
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

    const execCol = $app.findCollectionByNameOrId('execucoes_omie')
    const exec = new Record(execCol)
    exec.set('metodo', recurso === 'os' ? 'ListarOS' : 'ListarContasPagar')
    exec.set('endpoint', recurso === 'os' ? '/servicos/os/' : '/financas/contapagar/')
    exec.set('direcao', 'leitura')
    exec.set('iniciado_em', new DateTime().string())
    exec.set('resultado', 'ok')

    // projetos conhecidos (espelho) — usados para classificar despesas
    const projetos = []
    for (const p of $app.findRecordsByFilter('projetos_omie', '', '', 500, 0)) {
      projetos.push({
        codigo: p.getInt('codigo'),
        codInt: p.getString('cod_int'),
        notaFiscalId: p.getString('nota_fiscal_id'),
      })
    }

    let lidos = 0
    let aceitos = 0
    let divergencias = 0

    try {
      if (recurso === 'os') {
        const contratosConhecidos = []
        for (const c of $app.findRecordsByFilter('contratos', '', '', 500, 0)) {
          contratosConhecidos.push(normalizarCodigo(c.getString('codigo')))
        }

        // associações: as recebidas no corpo + as já persistidas em notas_fiscais
        const associacoes = {}
        const recebidas = body.associacoes || {}
        for (const k in recebidas) associacoes[String(k)] = normalizarCodigo(recebidas[k])
        for (const nf of $app.findRecordsByFilter(
          'notas_fiscais',
          'codigo_integracao_os != "" && contrato_id != ""',
          '',
          500,
          0,
        )) {
          const chave = nf.getString('codigo_integracao_os')
          if (!chave) continue
          try {
            const c = $app.findRecordById('contratos', nf.getString('contrato_id'))
            associacoes[chave] = normalizarCodigo(c.getString('codigo'))
          } catch (_) {}
        }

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
            inf.cNumContrato === undefined ? null : inf.cNumContrato,
            cCodInt,
            associacoes,
            contratosConhecidos,
          )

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
          rec.set('numero_os', numOS || String(osId === null ? '' : osId))
          rec.set('codigo_integracao_os', cCodInt)
          rec.set('valor', numeroOmie(cab.nValorTotal))
          rec.set('data_emissao', dataOmieParaISO(cab.dDtFat))
          rec.set('status', simNao(cab.cFaturada) ? 'emitida' : 'pendente')
          rec.set('projeto_omie', idValido(inf.nCodProj))
          rec.set('vinculo_os', v.estado)
          rec.set('motivo_vinculo', v.motivo)

          if (v.codigoContrato) {
            try {
              const contrato = $app.findFirstRecordByFilter('contratos', 'codigo = {:c}', {
                c: v.codigoContrato,
              })
              rec.set('contrato_id', contrato.id)
            } catch (_) {}
          }

          $app.save(rec)
          aceitos++

          if (v.revisao) {
            const dvCol = $app.findCollectionByNameOrId('divergencias')
            const dv = new Record(dvCol)
            dv.set('origem', 'os_sem_contrato')
            dv.set('referencia', cCodInt || numOS || String(osId === null ? '' : osId))
            dv.set('descricao', 'OS ' + (numOS || osId) + ' sem vínculo com contrato: ' + v.motivo)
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

        for (const bruta of lista) {
          const omieId = idValido(bruta.codigo_lancamento_omie)
          const integ = String(bruta.codigo_lancamento_integracao || '')
          const v = vincularDespesa(bruta.codigo_projeto, integ, projetos)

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
            dv.set('referencia', integ || String(omieId === null ? '' : omieId))
            dv.set(
              'descricao',
              'Despesa de ' +
                numeroOmie(bruta.valor_documento) +
                ' sem NF vinculada: ' +
                v.motivo +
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
      exec.set('mensagem_erro', String(err).slice(0, 500))
      exec.set('resultado', 'erro')
      $app.logger().error('omie: falha na ingestão', 'error', String(err))
    }

    exec.set('finalizado_em', new DateTime().string())
    exec.set('registros_lidos', lidos)
    exec.set('registros_aceitos', aceitos)
    exec.set('registros_rejeitados', lidos - aceitos)
    $app.save(exec)

    return e.json(200, {
      ok: exec.getString('resultado') === 'ok',
      recurso: recurso,
      lidos: lidos,
      aceitos: aceitos,
      rejeitados: lidos - aceitos,
      divergencias: divergencias,
      execucao_id: exec.id,
    })
  },
  $apis.requireAuth(),
)
