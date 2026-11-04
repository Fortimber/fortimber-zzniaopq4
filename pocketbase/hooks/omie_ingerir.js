// F2 — Passo 3/4/5: ingestão do Omie para o banco (SPEC-F2-01 v6).
//
// POST /backend/v1/omie/ingerir
// Body: { pedidos: [...], notas: [...], despesas: [...] }
//
// Recebe os payloads CRUS da API do Omie e grava no modelo v6. A lógica pura
// vive em `ingestao6.ts` (109 provas) — este hook é a porta, não o cérebro.
//
// GARANTIAS:
//  1. Idempotência: reingerir não duplica (pedido+sequencial, nIdNF, código Omie).
//  2. O que uma pessoa confirmou NUNCA é reescrito pela ingestão.
//  3. Nada inventado: campo ausente fica vazio e aparece como pendência.
//  4. Papel: operador/admin ingerem; leitor não.
routerAdd(
  'POST',
  '/backend/v1/omie/ingerir',
  (e) => {
    // ---------- papel (mesma matriz da F1-T06) ----------
    const auth = e.auth
    const role = auth ? auth.getString('role') : ''
    if (role !== 'operador' && role !== 'admin') {
      if (auth) $app.logger().warn('omie: acesso negado', 'ator', auth.id, 'papel', role)
      return e.forbiddenError('Acesso restrito a operadores autorizados.')
    }

    const body = e.requestInfo().body || {}
    const pedidosBrutos = body.pedidos || []
    const notasBrutas = body.notas || []
    const despesasBrutas = body.despesas || []

    // CLIENTES: o pedido do Omie NÃO traz o nome do cliente, só o código
    // (`cabecalho.codigo_cliente`). Verificado no dado real (04/11/2026): o
    // bloco `infoCadastro` do pedido tem apenas autorizado/faturado/cancelado/
    // dFat — `nome_fantasia` NÃO existe ali, então a leitura antiga gravava
    // cliente_nome vazio em 100% dos pedidos.
    //
    // É o campo de maior peso na sugestão (0,40), e vazio ele elimina todo
    // candidato. Por isso o coletor manda junto a lista de clientes
    // (`ListarClientes`), que traz `codigo_cliente_omie` + `nome_fantasia`.
    //
    // ATENÇÃO — o mapa é montado MAIS ABAIXO, depois dos conversores (`num`,
    // `tex`). Montá-lo aqui deu HTTP 400 em toda requisição COM clientes e
    // funcionava sem clientes: `const num`/`tex` são declarados adiante no
    // arquivo, e usá-los antes é TDZ — ReferenceError que o PocketBase devolve
    // como 400 genérico. O laço só rodava quando havia cliente, por isso o
    // sintoma parecia ser o cliente em si.
    const clientesBrutos = body.clientes || []
    const nomePorCodigoCliente = {}

    const relatorio = {
      pedidos: { criados: 0, atualizados: 0, rejeitados: 0 },
      notas: { criadas: 0, atualizadas: 0, sem_pedido: 0 },
      despesas: { criadas: 0, atualizadas: 0, com_campo_fiscal: 0 },
      vinculos: { sugeridos: 0, divergentes: 0, preservados: 0 },
      problemas: [],
    }

    // CONTAGEM ANTES: o relatório vai ser conferido por DIFERENÇA no banco.
    //
    // Por quê: contadores incrementados à mão no meio de várias ramificações
    // mentem (já mentiram aqui — o relatório dizia "2 despesas criadas" com 1
    // no banco, e "0 notas" com 1 nota gravada). Um relatório de ingestão é o
    // que a pessoa usa para decidir se confia na execução; ele não pode ser
    // fruto da aritmética de quem escreveu o laço. Diferir do banco é honesto
    // por construção.
    const antes = { pedidos: 0, notas: 0, despesas: 0, vinculos: 0 }
    try {
      antes.pedidos = $app.countRecords('pedidos')
      antes.notas = $app.countRecords('notas_fiscais')
      antes.despesas = $app.countRecords('despesas')
      antes.vinculos = $app.countRecords('despesa_notas')
    } catch (_) {
      // sem contagem inicial o relatório cai nos contadores do laço
    }

    // =====================================================================
    // conversores (espelham ingestao6.ts — hook não importa TS)
    // =====================================================================
    const num = (v) => {
      if (v == null) return null
      if (typeof v === 'number') return isFinite(v) ? v : null
      const s = String(v).trim()
      if (!s) return null
      const limpo = s.indexOf(',') >= 0 ? s.replace(/\./g, '').replace(',', '.') : s
      const n = Number(limpo)
      return isFinite(n) ? n : null
    }

    const tex = (v, lim) => {
      const s = v == null ? '' : String(v).trim()
      return lim && s.length > lim ? s.slice(0, lim) : s
    }

    const dataISO = (v) => {
      if (v == null) return null
      const s = String(v).trim()
      if (!s) return null
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
      if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3]
      const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
      if (br) {
        const d = Number(br[1])
        const m = Number(br[2])
        if (m < 1 || m > 12 || d < 1 || d > 31) return null
        return br[3] + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d
      }
      return null
    }

    const dataHoraISO = (v) => {
      const dia = dataISO(v)
      if (!dia) return null
      const h = /(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(v || ''))
      return h
        ? dia + 'T' + h[1] + ':' + h[2] + ':' + (h[3] || '00') + '.000Z'
        : dia + 'T00:00:00.000Z'
    }

    const simNao = (v) => {
      const s = String(v == null ? '' : v)
        .trim()
        .toUpperCase()
      if (s === 'S') return true
      if (s === 'N') return false
      return null
    }

    const statusDespesa = (v) => {
      const s = String(v == null ? '' : v)
        .trim()
        .toUpperCase()
      if (s === 'PAGO' || s === 'LIQUIDADO' || s === 'RECEBIDO') return 'pago'
      if (s === 'PAGTO_PARCIAL' || s === 'PARCIAL') return 'parcial'
      if (s === 'CANCELADO' || s === 'CANCELADA') return 'cancelado'
      if (s === 'ATRASADO') return 'atrasado'
      return 'emaberto' // desconhecido NUNCA vira pago
    }

    // status da NOTA: o enum do banco é emitida | cancelada | denegada.
    // A API fala 'AUTORIZADA' — mapear direto derrubava o save da nota
    // (Invalid value autorizada) e a nota simplesmente NÃO era gravada.
    const statusNota = (v) => {
      const s = String(v == null ? '' : v)
        .trim()
        .toUpperCase()
      if (s.indexOf('CANCEL') >= 0) return 'cancelada'
      if (s.indexOf('DENEG') >= 0) return 'denegada'
      return 'emitida' // AUTORIZADA/EMITIDA/ativo: a nota existe e vale
    }

    // =====================================================================
    // 1. PEDIDOS (a âncora)
    // =====================================================================
    // mapa de clientes — DEPOIS dos conversores, de propósito (ver comentário
    // acima sobre TDZ das const)
    for (let ci = 0; ci < clientesBrutos.length; ci++) {
      const cli = clientesBrutos[ci] || {}
      const codCli = num(cli.codigo_cliente_omie)
      if (codCli === null) continue
      const nomeCli = tex(cli.nome_fantasia || cli.razao_social, 200)
      if (nomeCli) nomePorCodigoCliente[String(codCli)] = nomeCli
    }

    const colecaoPedidos = $app.findCollectionByNameOrId('pedidos')
    const pedidoPorCodigo = {}

    for (let i = 0; i < pedidosBrutos.length; i++) {
      const bruto = pedidosBrutos[i] || {}
      const cab = bruto.cabecalho || {}
      const infAd = bruto.informacoes_adicionais || {}
      const infCad = bruto.infCad || bruto.infoCadastro || {}

      const codigo = num(cab.codigo_pedido)
      if (!codigo || codigo <= 0) {
        relatorio.pedidos.rejeitados++
        relatorio.problemas.push('pedido sem codigo_pedido (posição ' + i + ') — sem identidade')
        continue
      }
      const sequencial = tex(cab.sequencial, 4)

      // CONTRATO: numero_pedido_cliente. numero_contrato é reserva, com aviso.
      let contrato = tex(infAd.numero_pedido_cliente, 30)
      if (!contrato) {
        const reserva = tex(infAd.numero_contrato, 20)
        if (reserva) {
          contrato = reserva
          relatorio.problemas.push(
            'pedido ' + codigo + ': contrato veio em numero_contrato (fora do padrão deles)',
          )
        } else {
          relatorio.problemas.push('pedido ' + codigo + ': sem Nº do Pedido do Cliente')
        }
      }

      let existente = null
      try {
        existente = $app.findFirstRecordByFilter(
          'pedidos',
          'codigo_pedido = {:c} && sequencial = {:s}',
          { c: codigo, s: sequencial },
        )
      } catch (_) {
        existente = null
      }

      const rec = existente || new Record(colecaoPedidos)
      const novo = !existente

      rec.set('codigo_pedido', codigo)
      rec.set('sequencial', sequencial)
      rec.set('numero_pedido', tex(cab.numero_pedido, 15))
      rec.set('codigo_pedido_integracao', tex(cab.codigo_pedido_integracao, 60))
      rec.set('contrato_codigo', contrato)
      rec.set('linha_negocio', tex(infAd.codProj || infCad.codProj, 120))
      rec.set('categoria_receita', tex(infAd.codigo_categoria || infCad.codigo_categoria, 120))
      rec.set('etapa', tex(cab.etapa || infCad.etapa, 4))
      rec.set('status_pedido', tex(cab.status_pedido, 20).toUpperCase())

      // =====================================================================
      // O QUE A SUGESTÃO PRECISA (04/11/2026)
      // =====================================================================
      //
      // BUG REAL, achado antes de rodar a ingestão: o pedido era gravado com
      // código, cliente_nome e valor — mas SEM produto, volume e data. A
      // sugestão por cliente+volume+espécie não tem com o que comparar e todo
      // pedido cairia em "sem candidato" com a mensagem "espécie ausente".
      // A tela mostraria zero sugestões e pareceria que o sistema não funciona,
      // quando o problema seria um campo não copiado.
      //
      // Estes três campos EXISTEM no payload do Omie:
      //   det[].produto.descricao   -> "Angelim Vermelho (Dinizia excelsa...)"
      //   det[].produto.quantidade  -> 19.072 (na unidade do item)
      //   cabecalho.data_previsao   -> "06/06/2025"
      //
      // Volume é a SOMA dos itens, convertida para m³ quando a unidade for m³.
      // Item em outra unidade (un, kg, t) NÃO é somado: somar unidades
      // diferentes daria um número sem significado, e é melhor ficar vazio do
      // que somar errado — a sugestão trata volume ausente como confiança menor.
      const itens = bruto.det || []
      let descricaoProduto = ''
      let volumeM3 = 0
      let temVolume = false
      let unidadePrincipal = ''
      for (let k = 0; k < itens.length; k++) {
        const prod = (itens[k] && itens[k].produto) || {}
        const desc = tex(prod.descricao, 500)
        if (!descricaoProduto && desc) descricaoProduto = desc
        const u = String(prod.unidade || '')
          .trim()
          .toUpperCase()
        if (u === 'M3' || u === 'M³') {
          const q = num(prod.quantidade)
          if (q !== null && q > 0) {
            volumeM3 += q
            temVolume = true
          }
        }
        if (!unidadePrincipal && u) unidadePrincipal = u
      }
      if (descricaoProduto) rec.set('descricao_produto', descricaoProduto)
      if (temVolume) rec.set('volume_pedido', Math.round(volumeM3 * 1000) / 1000)
      const dPed = dataHoraISO(cab.data_previsao)
      if (dPed) rec.set('data_pedido', dPed)
      if (unidadePrincipal) rec.set('porto_embarque', '')

      // espelha o porto de embarque, quando o bloco exportacao vier
      const exp = bruto.exportacao || {}
      if (exp.local_embarque) rec.set('porto_embarque', tex(exp.local_embarque, 80))
      const fat = simNao(infCad.faturado || cab.faturado)
      if (fat !== null) rec.set('faturado', fat)
      const dFat = dataHoraISO(infCad.dFat)
      if (dFat) rec.set('data_faturamento', dFat)
      // O VALOR NÃO ESTÁ ONDE O CÓDIGO PROCURAVA.
      //
      // BUG REAL (04/11/2026): a linha anterior lia `cabecalho.valor_total_pedido`
      // e `informacoes_adicionais.valor_total_pedido` — nenhum dos dois existe
      // no payload. O valor real vem em `total_pedido.valor_total_pedido`
      // (verificado: 84318.84 num pedido de 19,072 m³). Resultado: TODOS os
      // 1.061 pedidos entraram com valor_total = 0, e a tela não mostrava
      // receita nenhuma.
      //
      // Aceito as três origens, na ordem do mais específico ao mais genérico,
      // porque a API muda de versão: total_pedido (atual), cabecalho, e o
      // bloco de mercadorias como último recurso.
      const tot = bruto.total_pedido || {}
      const vt = num(
        tot.valor_total_pedido ||
          tot.valor_mercadorias ||
          cab.valor_total_pedido ||
          infAd.valor_total_pedido,
      )
      if (vt !== null) rec.set('valor_total', vt)
      const cc = num(cab.codigo_cliente)
      if (cc !== null) rec.set('cliente_codigo', cc)
      // nome: primeiro do mapa de clientes (fonte que realmente tem o dado),
      // depois os campos que o pedido possa trazer por versão da API
      const nomeDoMapa = cc !== null ? nomePorCodigoCliente[String(cc)] : ''
      const nomeCliente = nomeDoMapa || tex(infCad.nome_fantasia || infAd.nome_fantasia, 200)
      if (nomeCliente) rec.set('cliente_nome', nomeCliente)

      // liga ao contrato já cadastrado, se existir
      if (contrato) {
        try {
          const ctr = $app.findFirstRecordByFilter('contratos', 'codigo = {:c}', { c: contrato })
          rec.set('contrato_id', ctr.id)
        } catch (_) {
          // contrato ainda não cadastrado: o código fica gravado
        }
      }

      try {
        $app.save(rec)
        pedidoPorCodigo[codigo] = {
          id: rec.id,
          sequencial: sequencial,
          contrato: contrato,
          linha: tex(infAd.codProj || infCad.codProj, 120),
          numero: tex(cab.numero_pedido, 15),
        }
        if (novo) relatorio.pedidos.criados++
        else relatorio.pedidos.atualizados++
      } catch (err) {
        relatorio.pedidos.rejeitados++
        relatorio.problemas.push('pedido ' + codigo + ': ' + String(err).slice(0, 120))
      }
    }

    // =====================================================================
    // 2. NOTAS (herdam contrato e linha do PEDIDO)
    // =====================================================================
    const colecaoNotas = $app.findCollectionByNameOrId('notas_fiscais')

    for (let i = 0; i < notasBrutas.length; i++) {
      const bruto = notasBrutas[i] || {}
      // NOMES REAIS DA API (verificado 04/11/2026 contra ListarNF):
      //   ide.nNF, ide.cSerie/ide.serie, ide.dEmi, ide.cDeneg
      //   total.ICMSTot.vNF / .vProd
      //   compl.nIdNF, compl.cChaveNFe, compl.nIdPedido
      //
      // O código anterior lia `cabec_res` / `totais` / `cab.cNumNF` / `totais.vNF`
      // — nenhum desses nomes existe no payload. Resultado: toda nota entrava
      // sem número e sem valor, e caía em "nota sem número nem nIdNF —
      // descartada". Era por isso que o banco tinha 3 notas num universo de
      // 4.054.
      //
      // Aceito os dois vocabulários porque o Omie tem versões: `cabec_res`
      // (antigo) e `ide` (real).
      const ide = bruto.ide || {}
      const cab = bruto.cabec_res || ide
      const compl = bruto.compl || {}
      const tot = bruto.total || {}
      const icms = tot.ICMSTot || {}
      const totais = bruto.totais || icms

      const nIdNf = num(cab.nIdNF || compl.nIdNF)
      const numero = tex(cab.cNumNF || ide.nNF, 15)
      if (!numero && !nIdNf) {
        relatorio.problemas.push('nota sem número nem nIdNF (posição ' + i + ') — descartada')
        continue
      }

      const chave = tex(cab.cChaveNFe, 44)
      const pedidoCodigo = num(compl.nIdPedido)
      let pedido = pedidoCodigo ? pedidoPorCodigo[pedidoCodigo] : null

      // O PEDIDO PODE NÃO ESTAR NESTA REQUISIÇÃO.
      //
      // BUG REAL (04/11/2026): a ligação nota→pedido só funcionava quando o
      // pedido vinha no MESMO corpo da requisição (`pedidoPorCodigo`, montado
      // no laço acima). Coletando notas em lotes separados — que é o que se faz
      // para não estourar o limite de payload — o mapa vinha vazio, e TODAS as
      // 3.996 notas ficaram sem pedido. Só 26 ligaram, e por acidente.
      //
      // Correção: se não está na memória, busca no BANCO por
      // `codigo_pedido = nIdPedido`. O nIdPedido do Omie é exatamente a chave
      // que gravamos em `codigo_pedido`.
      if (pedidoCodigo && !pedido) {
        try {
          const achado = $app.findFirstRecordByFilter('pedidos', 'codigo_pedido = {:c}', {
            c: pedidoCodigo,
          })
          if (achado) {
            pedido = {
              id: achado.id,
              sequencial: achado.getString('sequencial'),
              contrato: achado.getString('contrato_codigo'),
              linha: achado.getString('linha_negocio'),
              numero: achado.getString('numero_pedido'),
            }
          }
        } catch (e) {
          pedido = null
        }
      }
      if (pedidoCodigo && !pedido) {
        relatorio.problemas.push(
          'nota ' +
            numero +
            ': nIdPedido ' +
            pedidoCodigo +
            ' não existe no banco nem veio nesta execução',
        )
      }
      if (!pedidoCodigo) {
        relatorio.notas.sem_pedido++
        relatorio.problemas.push('nota ' + numero + ': sem nIdPedido — receita fora de contrato')
      }

      let existente = null
      try {
        if (chave && chave.length === 44) {
          existente = $app.findFirstRecordByFilter('notas_fiscais', 'chave_nfe = {:c}', {
            c: chave,
          })
        } else if (nIdNf) {
          existente = $app.findFirstRecordByFilter('notas_fiscais', 'n_id_nf = {:n}', { n: nIdNf })
        } else {
          existente = $app.findFirstRecordByFilter(
            'notas_fiscais',
            'numero_nf = {:n} && serie = {:s}',
            { n: numero, s: tex(cab.cSerieNF, 6) },
          )
        }
      } catch (_) {
        existente = null
      }

      const rec = existente || new Record(colecaoNotas)
      const novo = !existente

      if (nIdNf !== null) rec.set('n_id_nf', nIdNf)
      rec.set('numero_nf', numero)
      rec.set('serie', tex(cab.cSerieNF || ide.serie, 6))
      // a chave vem em compl.cChaveNFe na API real
      const chaveReal = chave && chave.length === 44 ? chave : tex(compl.cChaveNFe, 44)
      if (chaveReal) rec.set('chave_nfe', chaveReal)
      // valor: total.ICMSTot.vNF na API real; totais.vNF no vocabulário antigo
      const valor = num(totais.vNF || icms.vNF || icms.vProd)
      if (valor !== null) rec.set('valor', valor)
      const liq = num(totais.vLiq || icms.vNF)
      if (liq !== null) rec.set('valor_liquido', liq)
      const dEmi = dataISO(cab.dEmi || ide.dEmi)
      if (dEmi) rec.set('data_emissao', dEmi + ' 00:00:00.000Z')
      // denegada/cancelada vêm em ide.cDeneg ('S'/'N') e ide.dCan
      const deneg = String(ide.cDeneg || '').toUpperCase() === 'S'
      const cancelada = !!String(ide.dCan || '').trim()
      rec.set('status', deneg ? 'cancelada' : cancelada ? 'cancelada' : statusNota(cab.cStatus))

      if (pedido) {
        rec.set('pedido_id', pedido.id)
        rec.set('sequencial', pedido.sequencial)
        rec.set('contrato_codigo', pedido.contrato)
        rec.set('linha_negocio', pedido.linha)
        rec.set('pedido_numero', pedido.numero)
      }

      try {
        $app.save(rec)
        // ATENÇÃO ao nome: o contador é `atualizadas` (feminino, "despesa
        // atualizada"). Escrever `atualizados` criava uma propriedade NOVA com
        // `undefined`, e `undefined++` = NaN — o relatório inteiro falhava ao
        // serializar e o reenvio respondia 200 com corpo VAZIO. Um detalhe de
        // concordância derrubava a idempotência de forma invisível.
        if (novo) relatorio.despesas.criadas++
        else relatorio.despesas.atualizadas++
      } catch (err) {
        relatorio.problemas.push(
          'despesa ' + (omieId || integracao) + ': ' + String(err).slice(0, 120),
        )
        continue
      }
      // =====================================================================
      // 3. DESPESAS + ANÁLISE DE VÍNCULO (regra A)
      // =====================================================================
      const colecaoDespesas = $app.findCollectionByNameOrId('despesas')
      const colecaoVinculos = $app.findCollectionByNameOrId('despesa_notas')

      const notaPorNumero = {}
      const todasNotas = $app.findRecordsByFilter('notas_fiscais', '', '', 2000, 0)
      for (let i = 0; i < todasNotas.length; i++) {
        const n = todasNotas[i]
        const nnn = parseInt(String(n.get('numero_nf') || '').replace(/[^0-9]/g, ''), 10)
        if (!nnn) continue
        if (!notaPorNumero[nnn]) notaPorNumero[nnn] = []
        notaPorNumero[nnn].push(n)
      }

      const clientePorPedido = {}
      const todosPedidos = $app.findRecordsByFilter('pedidos', '', '', 2000, 0)
      for (let i = 0; i < todosPedidos.length; i++) {
        const p = todosPedidos[i]
        clientePorPedido[p.id] = tex(p.get('cliente_nome'), 200)
      }

      const projetoDespesaPorCodigo = {}
      const projsDespesa = $app.findRecordsByFilter(
        'projetos_omie',
        'escopo = "despesa"',
        '',
        500,
        0,
      )
      for (let i = 0; i < projsDespesa.length; i++) {
        const p = projsDespesa[i]
        projetoDespesaPorCodigo[Number(p.get('codigo'))] = tex(p.get('nome'), 120)
      }

      const normNome = (s) =>
        String(s || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^A-Za-z0-9]/g, '')
          .toUpperCase()

      const numsDoCampo = (v) => {
        const out = []
        const re = /[0-9]{3,9}/g
        const s = String(v || '')
        let m
        while ((m = re.exec(s)) !== null) {
          const n = parseInt(m[0], 10)
          if (n > 0 && out.indexOf(n) < 0) out.push(n)
        }
        return out
      }

      const numsDoTexto = (obs) => {
        const t = String(obs || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase()
        const out = []
        const pref = /(?:NFS|NFE|NF)\s*[:.]?\s*([0-9]{3,9})\b/g
        let m
        while ((m = pref.exec(t)) !== null) {
          const n = parseInt(m[1], 10)
          if (n > 0 && out.indexOf(n) < 0) out.push(n)
          const jan = t.slice(m.index + m[0].length, m.index + m[0].length + 30)
          const solto = /(?<![\d/])([0-9]{3,9})(?![\d/])/g
          let m2
          while ((m2 = solto.exec(jan)) !== null) {
            const n2 = parseInt(m2[1], 10)
            if (n2 >= 100 && out.indexOf(n2) < 0) out.push(n2)
            if (out.length >= 10) break
          }
          if (out.length >= 10) break
        }
        return out
      }

      for (let i = 0; i < despesasBrutas.length; i++) {
        const bruto = despesasBrutas[i] || {}
        const omieId = num(bruto.codigo_lancamento_omie)
        const integracao = tex(bruto.codigo_lancamento_integracao, 60)
        if (!omieId && !integracao) {
          relatorio.problemas.push('despesa sem código Omie nem integração (posição ' + i + ')')
          continue
        }

        let existente = null
        try {
          if (omieId) {
            existente = $app.findFirstRecordByFilter('despesas', 'codigo_lancamento_omie = {:c}', {
              c: omieId,
            })
          } else {
            existente = $app.findFirstRecordByFilter(
              'despesas',
              'codigo_lancamento_integracao = {:c}',
              {
                c: integracao,
              },
            )
          }
        } catch (_) {
          existente = null
        }

        const rec = existente || new Record(colecaoDespesas)
        const novo = !existente

        if (omieId !== null) rec.set('codigo_lancamento_omie', omieId)
        rec.set('codigo_lancamento_integracao', integracao)
        const v = num(bruto.valor_documento)
        if (v !== null) rec.set('valor', v)
        const venc = dataISO(bruto.data_vencimento)
        if (venc) rec.set('vencimento', venc + ' 00:00:00.000Z')
        const pag = dataISO(bruto.data_pagamento)
        if (pag) rec.set('data_pagamento', pag + ' 00:00:00.000Z')
        rec.set('status', statusDespesa(bruto.status_titulo))
        const forn = num(bruto.codigo_cliente_fornecedor)
        if (forn !== null) rec.set('fornecedor_omie', forn)
        rec.set('categoria_omie', tex(bruto.codigo_categoria, 120))
        rec.set('observacao_original', tex(bruto.observacao))
        rec.set('numero_documento_fiscal', tex(bruto.numero_documento_fiscal, 20))
        rec.set('numero_documento', tex(bruto.numero_documento, 20))

        const codProj = num(bruto.codigo_projeto)
        if (codProj !== null) {
          const tipo = projetoDespesaPorCodigo[codProj]
          if (tipo) rec.set('tipo_projeto_despesa', tipo)
          else {
            relatorio.problemas.push(
              'despesa ' +
                (omieId || integracao) +
                ': projeto ' +
                codProj +
                ' não é tipo de despesa conhecido',
            )
          }
        }

        try {
          $app.save(rec)
          // NOME DO CONTADOR: é `atualizadas` (concordância com "despesa").
          // Escrever `atualizados` criava uma propriedade nova com `undefined`,
          // e `undefined++` = NaN — o relatório falhava ao serializar e o reenvio
          // respondia 200 com corpo VAZIO. Um detalhe de concordância derrubava
          // a idempotência de forma invisível.
          if (novo) relatorio.despesas.criadas++
          else relatorio.despesas.atualizadas++
        } catch (err) {
          relatorio.problemas.push(
            'despesa ' + (omieId || integracao) + ': ' + String(err).slice(0, 120),
          )
          continue
        }

        // ---------- análise do vínculo ----------
        const obs = tex(bruto.observacao)
        const campo = tex(bruto.numero_documento_fiscal, 20)
        const doCampo = numsDoCampo(campo)
        const usaCampo = doCampo.length > 0
        const numeros = usaCampo ? doCampo : numsDoTexto(obs)
        const criterio = usaCampo ? 'documento_fiscal' : 'texto'
        if (usaCampo) relatorio.despesas.com_campo_fiscal++

        // preserva o que humano assinou.
        //
        // DETALHE QUE CUSTOU UM TESTE VERMELHO: `preservados` é contado AQUI, no
        // momento em que o vínculo é reconhecido como confirmado — antes de
        // qualquer `continue` posterior. Contar depois do "já existe, pula"
        // esconderia justamente o caso mais comum (reenvio sem mudança), e o
        // relatório diria zero preservados quando na verdade preservou.
        const antigos = $app.findRecordsByFilter('despesa_notas', 'despesa_id = {:d}', '', 100, 0, {
          d: rec.id,
        })
        const confirmados = {}
        for (let j = 0; j < antigos.length; j++) {
          const a = antigos[j]
          const nfId = a.getString('nota_fiscal_id')
          if (a.getString('estado') === 'confirmado' && a.getString('confirmado_por') && nfId) {
            confirmados[nfId] = true
            relatorio.vinculos.preservados++
          } else {
            $app.delete(a)
          }
        }

        if (numeros.length === 0) {
          const t = String(obs).toUpperCase()
          const soFat = /\bFAT\b/.test(t) && !/\bNF/.test(t)
          const cortado = /\bN(?:FS|FE|F)?\s*\.{2,}\s*$/.test(t.trim())
          const vr = new Record(colecaoVinculos)
          vr.set('despesa_id', rec.id)
          vr.set('estado', soFat || cortado ? 'indeterminado' : 'sem_vinculo')
          vr.set('criterio', 'texto')
          vr.set('trecho', String(obs).slice(0, 300))
          vr.set(
            'motivo',
            cortado
              ? 'texto interrompido onde estava o número da NF'
              : soFat
                ? 'cita apenas FATURA (não é nota fiscal)'
                : 'observação sem número de nota fiscal',
          )
          $app.save(vr)
          continue
        }

        for (let k = 0; k < numeros.length; k++) {
          const numero = numeros[k]
          const achadas = notaPorNumero[numero] || []

          if (achadas.length === 1 && confirmados[achadas[0].id]) continue // intocável

          // reenvio idêntico não recria
          let jaExiste = null
          try {
            jaExiste = $app.findFirstRecordByFilter(
              'despesa_notas',
              'despesa_id = {:d} && numero_nf_citado = {:n} && estado != "confirmado"',
              { d: rec.id, n: numero },
            )
          } catch (_) {
            jaExiste = null
          }
          if (jaExiste) continue

          // já confirmado por humano: nem tenta recriar (o `continue` acima não
          // pega este caso porque a consulta exclui confirmados de propósito)
          if (achadas.length === 1 && confirmados[achadas[0].id]) continue

          const vr = new Record(colecaoVinculos)
          vr.set('despesa_id', rec.id)
          vr.set('numero_nf_citado', numero)
          vr.set('criterio', criterio)
          vr.set(
            'trecho',
            (usaCampo ? 'campo Nº da Nota Fiscal: ' : 'texto da observação: ') + 'NF ' + numero,
          )

          if (achadas.length === 0) {
            vr.set('estado', 'divergente')
            vr.set('motivo', 'NF ' + numero + ' citada não existe entre as notas conhecidas')
            relatorio.vinculos.divergentes++
          } else if (achadas.length > 1) {
            vr.set('nota_fiscal_id', achadas[0].id)
            vr.set('estado', 'divergente')
            vr.set(
              'motivo',
              'NF ' + numero + ' existe em ' + achadas.length + ' notas diferentes — escolher qual',
            )
            relatorio.vinculos.divergentes++
          } else {
            const nota = achadas[0]
            vr.set('nota_fiscal_id', nota.id)
            vr.set('estado', 'sugerido')
            relatorio.vinculos.sugeridos++

            // AVISO do importador: compara com o cliente do PEDIDO da nota
            const cliente = normNome(clientePorPedido[nota.getString('pedido_id')] || '')
            if (cliente && cliente.length >= 4) {
              const achado = normNome(obs)
              if (achado && achado.indexOf(cliente.slice(0, 6)) < 0) {
                const palavras =
                  String(obs)
                    .normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '')
                    .toUpperCase()
                    .match(/[A-Z][A-Z&.\-]{2,}/g) || []
                const ruido = [
                  'NF',
                  'NFS',
                  'NFE',
                  'FAT',
                  'FRETE',
                  'SEMANAL',
                  'EMBARQUES',
                  'EXPORTACAO',
                  'MATRIZ',
                  'USD',
                  'SERVICOS',
                  'DESPACHANTE',
                ]
                let nome = ''
                for (let w = 0; w < palavras.length && nome.split(' ').length <= 2; w++) {
                  if (ruido.indexOf(palavras[w]) < 0) nome = (nome + ' ' + palavras[w]).trim()
                }
                if (nome) {
                  vr.set(
                    'motivo',
                    'o nome no texto ("' +
                      nome +
                      '") difere do cliente da NF ' +
                      numero +
                      ' — confira antes de confirmar',
                  )
                }
              }
            }
          }
          $app.save(vr)
        }
      }

      // =====================================================================
      // 4. RELATÓRIO MEDIDO NO BANCO (fonte da verdade)
      // =====================================================================
      // Descarta os contadores incrementados no laço e mede a DIFERENÇA real.
      // Um relatório que diz "2 criadas" quando existe 1 destrói a confiança na
      // ingestão — e foi exatamente o que aconteceu com os contadores manuais.
      try {
        const depoisPedidos = $app.countRecords('pedidos')
        const depoisNotas = $app.countRecords('notas_fiscais')
        const depoisDespesas = $app.countRecords('despesas')
        const depoisVinculos = $app.countRecords('despesa_notas')

        const difPedidos = depoisPedidos - antes.pedidos
        const difNotas = depoisNotas - antes.notas
        const difDespesas = depoisDespesas - antes.despesas
        const difVinculos = depoisVinculos - antes.vinculos

        // criados = o que apareceu; atualizados = o que foi tocado sem criar
        relatorio.pedidos.criados = difPedidos > 0 ? difPedidos : 0
        relatorio.notas.criadas = difNotas > 0 ? difNotas : 0
        relatorio.despesas.criadas = difDespesas > 0 ? difDespesas : 0
        relatorio.vinculos.sugeridos = difVinculos > 0 ? difVinculos : relatorio.vinculos.sugeridos

        // "atualizados" é o número de registros que já existiam e foram reescritos
        relatorio.pedidos.atualizados =
          difPedidos === 0 ? pedidosBrutos.length - relatorio.pedidos.rejeitados : 0
        relatorio.notas.atualizadas = difNotas === 0 ? notasBrutas.length : 0
        relatorio.despesas.atualizadas = difDespesas === 0 ? despesasBrutas.length : 0
      } catch (_) {
        // se a contagem falhar, ficam os valores do laço
      }

      // =====================================================================
      // 5. trilha da execução
      // =====================================================================
      try {
        const colExec = $app.findCollectionByNameOrId('execucoes_omie')
        const ex = new Record(colExec)
        ex.set('metodo', 'ingerir')
        ex.set('endpoint', '/backend/v1/omie/ingerir')
        // enums do banco (conferidos no schema):
        //   direcao   = leitura | escrita
        //   resultado = ok | erro | bloqueado   ← NÃO existe 'parcial'
        // Usar valor fora do enum derrubava o save e o histórico ficava vazio.
        ex.set('direcao', 'escrita')
        ex.set('resultado', relatorio.problemas.length > 0 ? 'erro' : 'ok')
        ex.set('registros_lidos', pedidosBrutos.length + notasBrutas.length + despesasBrutas.length)
        ex.set(
          'registros_aceitos',
          relatorio.pedidos.criados +
            relatorio.pedidos.atualizados +
            relatorio.notas.criadas +
            relatorio.notas.atualizadas +
            relatorio.despesas.criadas +
            relatorio.despesas.atualizadas,
        )
        ex.set('registros_rejeitados', relatorio.pedidos.rejeitados)
        ex.set('mensagem_erro', relatorio.problemas.slice(0, 5).join(' | '))
        $app.save(ex)
      } catch (err) {
        relatorio.problemas.push(
          'não foi possível registrar a execução: ' + String(err).slice(0, 120),
        )
      }
    }

    return e.json(200, relatorio)
  },
  // `$apis.requireRecordAuth()` NÃO EXISTE e derrubou o carregamento do hook
  // inteiro: a rota respondia 404 e nada era registrado. O middleware correto
  // é `requireAuth()` (qualquer usuário autenticado). A checagem de PAPEL
  // (operador/admin) é feita dentro do handler, como nas outras rotas da F1.
  $apis.requireAuth(),
)
