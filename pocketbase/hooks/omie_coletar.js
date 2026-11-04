// F2 — COLETOR: busca os dados no Omie e entrega para a ingestão.
//
// POST /backend/v1/omie/coletar
// Body: { dias?: number, recursos?: ['pedidos','notas','despesas'] }
//
// O QUE ESTE ARQUIVO FAZ: chama a API do Omie, pagina, classifica a resposta e
// repassa os payloads CRUS para a ingestão. Ele NÃO decide vínculo e NÃO grava
// regra de negócio — isso é do outro hook.
//
// Por que separado: a coleta depende de rede (falha, timeout, rate limit) e a
// ingestão é determinística. Misturar as duas faria um erro de rede virar um
// registro pela metade.
//
// CREDENCIAIS: vêm de $secrets (OMIE_APP_KEY / OMIE_APP_SECRET). Nunca no
// código, nunca no corpo da requisição de quem chama.
routerAdd(
  'POST',
  '/backend/v1/omie/coletar',
  (e) => {
    const auth = e.auth
    const role = auth ? auth.getString('role') : ''
    if (role !== 'operador' && role !== 'admin') {
      if (auth) $app.logger().warn('omie: coleta negada', 'ator', auth.id, 'papel', role)
      return e.forbiddenError('Acesso restrito a operadores autorizados.')
    }

    const body = e.requestInfo().body || {}

    // MULTI-EMPRESA (04/11/2026): a Fortimber tem CINCO empresas no Omie, cada
    // uma com sua credencial. A versão anterior lia OMIE_APP_KEY/OMIE_APP_SECRET
    // — chaves que não existem mais — e por isso devolvia "sem credencial"
    // mesmo com as cinco configuradas.
    //
    // `empresa` escolhe qual usar (1..5, ou o nome). Sem ele, usa a 1.
    const empresaPedida = String(body.empresa || '1').trim()
    let indice = Number(empresaPedida)
    let nomeEmpresa = ''
    if (!isFinite(indice) || indice < 1 || indice > 5) {
      // aceita o nome: 'BelemFortimber0001'
      indice = 0
      for (let n = 1; n <= 5; n++) {
        if (
          String($secrets.get('OMIE_EMPRESA_' + n + '_NOME') || '').toUpperCase() ===
          empresaPedida.toUpperCase()
        ) {
          indice = n
          break
        }
      }
      if (indice === 0) {
        return e.json(400, {
          ok: false,
          erro: 'empresa desconhecida: ' + empresaPedida,
          acoes: ['use 1..5 ou o nome exato da empresa'],
        })
      }
    }
    nomeEmpresa = String($secrets.get('OMIE_EMPRESA_' + indice + '_NOME') || 'empresa ' + indice)
    const appKey = $secrets.get('OMIE_EMPRESA_' + indice + '_APP_KEY') || ''
    const appSecret = $secrets.get('OMIE_EMPRESA_' + indice + '_APP_SECRET') || ''

    // SEM CREDENCIAL é diferente de "nada a coletar". Dizer 0 registros aqui
    // faria o operador achar que o Omie está vazio quando o conector está
    // simplesmente desligado.
    if (!appKey || !appSecret) {
      return e.json(200, {
        ok: false,
        semCredencial: true,
        acoes: [
          'app_key/app_secret não configurados — configure os secrets OMIE_APP_KEY e OMIE_APP_SECRET',
        ],
        porRecurso: [],
      })
    }

    // ---------- janela ----------
    //
    // ATENÇÃO: com a janela curta, os pedidos ANTERIORES ficam de fora e a
    // sugestão deles nunca acontece. Aceita `de`/`ate` explícitos em ISO para
    // carregar um histórico.
    const hoje = new Date()
    const dias = Number(body.dias) > 0 ? Number(body.dias) : 30
    const isoDe = String(body.de || '').trim()
    const isoAte = String(body.ate || '').trim()
    let de
    let ate
    if (/^\d{4}-\d{2}-\d{2}$/.test(isoDe) && /^\d{4}-\d{2}-\d{2}$/.test(isoAte)) {
      de = isoDe
      ate = isoAte
    } else {
      ate = hoje.toISOString().slice(0, 10)
      const deData = new Date(hoje)
      deData.setUTCDate(deData.getUTCDate() - dias)
      de = deData.toISOString().slice(0, 10)
    }

    const dataOmie = (iso) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''))
      if (!m) throw new Error('data inválida: ' + iso)
      return m[3] + '/' + m[2] + '/' + m[1]
    }

    const RECURSOS = {
      pedidos: {
        endpoint: 'https://app.omie.com.br/api/v1/produtos/pedido/',
        metodo: 'ListarPedidos',
        // ListarPedidos NÃO ACEITA FILTRO DE DATA. Testado em 04/11/2026 com
        // dDtPrevisao/dDtEmissao/dDtFaturamento/dDtCadastro, nos dois sentidos:
        // todos devolvem "Tag [X] não faz parte da estrutura do tipo complexo".
        //
        // Isso é uma armadilha real: a versão anterior mandava dDtPrevisao_de e
        // _ate porque o código *parecia* certo, e a coleta de pedidos falhava
        // com "servidor" (HTTP 500 do Omie) sem ninguém notar — só as notas e
        // despesas entravam. Campo null aqui = sem filtro, pagina tudo.
        campoData: null,
        campoLista: 'pedido_venda_produto',
        campoTotalPaginas: 'nTotPaginas',
      },
      // CLIENTES: necessários porque o pedido só traz o CÓDIGO do cliente.
      // Sem esta lista, `cliente_nome` entra vazio e a sugestão — que pesa o
      // cliente em 0,40 — não tem candidato para nenhum pedido.
      clientes: {
        endpoint: 'https://app.omie.com.br/api/v1/geral/clientes/',
        metodo: 'ListarClientes',
        campoData: null, // ListarClientes não aceita filtro de data
        campoLista: 'clientes_cadastro',
        campoTotalPaginas: 'total_de_paginas',
      },
      notas: {
        endpoint: 'https://app.omie.com.br/api/v1/produtos/nfconsultar/',
        metodo: 'ListarNF',
        campoData: 'dEmi',
        campoLista: 'nfCadastro',
        campoTotalPaginas: 'nTotPaginas',
      },
      despesas: {
        endpoint: 'https://app.omie.com.br/api/v1/financas/contapagar/',
        metodo: 'ListarContasPagar',
        campoData: 'dDtVenc',
        campoLista: 'conta_pagar_cadastro',
        campoTotalPaginas: 'nTotPaginas',
      },
    }

    const pedidosQueridos =
      Array.isArray(body.recursos) && body.recursos.length > 0
        ? body.recursos
        : ['pedidos', 'clientes', 'notas', 'despesas']

    // ---------- classificação da resposta (espelha coletor6.ts) ----------
    const classificar = (recurso, statusCode, corpo, erro) => {
      if (erro) return { tipo: 'transporte', mensagem: String(erro).slice(0, 200) }
      if (statusCode === 429) return { tipo: 'rate_limit' }
      if (statusCode === 401 || statusCode === 403) return { tipo: 'credencial' }
      if (statusCode >= 500) return { tipo: 'servidor' }

      const fault = corpo && (corpo.faultstring || corpo.faultcode)
      if (fault) {
        const msg = String(corpo.faultstring || corpo.faultcode)
        const up = msg.toUpperCase()
        if (
          up.indexOf('APP_KEY') >= 0 ||
          up.indexOf('APP_SECRET') >= 0 ||
          up.indexOf('CREDENCIA') >= 0
        ) {
          return { tipo: 'credencial' }
        }
        if (up.indexOf('LIMITE') >= 0 || up.indexOf('RATE') >= 0 || up.indexOf('EXCEDID') >= 0) {
          return { tipo: 'rate_limit' }
        }
        return { tipo: 'cliente', mensagem: msg.slice(0, 200) }
      }
      if (statusCode >= 400) {
        return { tipo: 'cliente', mensagem: 'HTTP ' + statusCode }
      }

      const lista = Array.isArray(corpo && corpo[recurso.campoLista])
        ? corpo[recurso.campoLista]
        : []
      const totalPaginas = Number(
        (corpo && corpo[recurso.campoTotalPaginas]) || (lista.length > 0 ? 1 : 0),
      )
      const paginas =
        isFinite(totalPaginas) && totalPaginas > 0 ? totalPaginas : lista.length > 0 ? 1 : 0
      if (lista.length === 0) return { tipo: 'vazia', totalPaginas: paginas }
      return { tipo: 'ok', registros: lista, totalPaginas: paginas }
    }

    // 1.325 pedidos / 100 por página = 14 páginas. O teto de 50 serve para
    // pedidos e clientes (2.754 clientes = 28 páginas); 500 dá folga sem
    // permitir um laço infinito por bug de paginação.
    const MAX_PAGINAS = 500
    const resultado = { pedidos: [], clientes: [], notas: [], despesas: [] }
    const porRecurso = []
    const acoes = []
    let credencialRecusada = false

    // NÃO existe espera síncrona aqui, de propósito.
    //
    // A tentação é fazer busy-wait para "aguardar" o rate limit. Mas o goja é
    // single-threaded: um laço girando bloqueia a INSTÂNCIA INTEIRA — todos os
    // outros usuários, todas as outras rotas — por segundos. Isso é pior que
    // falhar a coleta. Em rate limit a coleta devolve o motivo e quem chama
    // (cron ou operador) agenda a próxima tentativa.

    for (let r = 0; r < pedidosQueridos.length; r++) {
      const nome = pedidosQueridos[r]
      const recurso = RECURSOS[nome]
      if (!recurso) {
        acoes.push('recurso desconhecido: ' + nome)
        continue
      }

      let pagina = 1
      let totalPaginas = 1
      let registros = 0
      let falhou = false
      let motivo = ''

      while (pagina <= totalPaginas && pagina <= MAX_PAGINAS) {
        let tentativa = 1
        let resposta = null

        while (tentativa <= 3) {
          const parametros = {}
          parametros.pagina = pagina
          // 100/página: a instância tem limite de memória e 500 registros de
          // pedido já pesam; 100 é o que cabe sem estourar.
          parametros.registros_por_pagina = 100
          // Só manda filtro de data quem ACEITA filtro de data. ListarClientes
          // não aceita — mandar `null` virava a chave "null" no JSON e o Omie
          // recusava a chamada inteira.
          if (recurso.campoData) {
            parametros[recurso.campoData] = dataOmie(de)
            parametros[recurso.campoData + '_ate'] = dataOmie(ate)
          }

          const corpoEnvio = {
            call: recurso.metodo,
            app_key: appKey,
            app_secret: appSecret,
            param: [parametros],
          }

          let statusCode = 0
          let corpoResposta = null
          let erroTransporte = null

          try {
            const res = $http.send({
              url: recurso.endpoint,
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(corpoEnvio),
              timeout: 120,
            })
            statusCode = res.statusCode
            try {
              corpoResposta =
                res.json !== undefined && res.json !== null
                  ? res.json
                  : JSON.parse(String(res.body || '{}'))
            } catch (parseErr) {
              corpoResposta = null
            }
          } catch (err) {
            erroTransporte = err
          }

          resposta = classificar(recurso, statusCode, corpoResposta, erroTransporte)

          // repetição imediata SÓ para falha de transporte (a conexão caiu, a
          // próxima pode funcionar). Rate limit e 5xx pedem espera, e esperar
          // aqui bloqueia a instância — esses são devolvidos como falha com o
          // motivo, para a próxima execução agendada tentar.
          const repetivelImediato = resposta.tipo === 'transporte'
          if (!repetivelImediato || tentativa >= 3) break
          tentativa++
        }

        if (resposta.tipo === 'credencial') {
          falhou = true
          motivo = 'credencial recusada pelo Omie'
          credencialRecusada = true
          break
        }
        if (
          resposta.tipo === 'cliente' ||
          resposta.tipo === 'transporte' ||
          resposta.tipo === 'rate_limit' ||
          resposta.tipo === 'servidor'
        ) {
          falhou = true
          motivo = resposta.mensagem || resposta.tipo
          break
        }
        if (resposta.tipo === 'vazia') {
          totalPaginas = 0
          break
        }

        // ok: acumula e vai para a próxima página
        totalPaginas = resposta.totalPaginas
        for (let i = 0; i < resposta.registros.length; i++) {
          const item = resposta.registros[i]

          // JANELA APLICADA AQUI quando a API não filtra (pedidos).
          //
          // Sem isto, "coletar 30 dias" traria 1.325 pedidos de anos atrás — e
          // o operador acharia que a janela funcionou. Filtrar do nosso lado é
          // honesto: o número na resposta corresponde ao que foi pedido.
          if (!recurso.campoData && nome === 'pedidos') {
            const cab = item.cabecalho || {}
            const dataTexto = cab.data_previsao || ''
            const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(dataTexto))
            if (m) {
              const iso = m[3] + '-' + m[2] + '-' + m[1]
              if (iso < de || iso > ate) {
                continue // fora da janela: não acumula
              }
            }
            // sem data legível: mantém, porque perder registro é pior que
            // trazer um a mais — a ingestão marca como incompleto
          }

          resultado[nome].push(item)
          registros++
        }
        pagina++
      }

      // teto de páginas atingido sem terminar: avisa em vez de fingir completo
      if (!falhou && totalPaginas > MAX_PAGINAS) {
        acoes.push(
          nome +
            ': ' +
            totalPaginas +
            ' páginas, limite de ' +
            MAX_PAGINAS +
            ' — reduza a janela para não perder registro',
        )
      }

      porRecurso.push({
        recurso: nome,
        paginasLidas: falhou ? 0 : Math.min(pagina - 1, MAX_PAGINAS),
        totalRegistros: registros,
        falhou: falhou,
        motivo: motivo,
      })

      if (falhou) acoes.push(nome + ': ' + motivo + ' — os dados deste recurso NÃO foram coletados')
    }

    // ---------- NÃO chama a ingestão daqui ----------
    //
    // A tentação é coletar e já gravar numa tacada só. Não faço, por dois
    // motivos concretos:
    //  1. a rota de ingestão exige um TOKEN DE USUÁRIO, e inventar um token
    //     dentro do hook seria dar ao processo um poder que ninguém autorizou;
    //  2. separar permite ao operador VER o que veio antes de gravar — e uma
    //     coleta que trouxe dado torto não contamina o banco.
    //
    // Quem chama faz as duas chamadas. O corpo desta resposta já traz os
    // payloads crus prontos para repassar.

    const total = porRecurso.reduce((s, r) => s + r.totalRegistros, 0)
    const ok = acoes.length === 0 && !credencialRecusada

    return e.json(200, {
      ok: ok,
      semCredencial: false,
      empresa: { indice: indice, nome: nomeEmpresa },
      janela: { de: de, ate: ate },
      porRecurso: porRecurso,
      totalRegistros: total,
      acoes: acoes,
      coletado: {
        pedidos: resultado.pedidos.length,
        clientes: resultado.clientes ? resultado.clientes.length : 0,
        notas: resultado.notas.length,
        despesas: resultado.despesas.length,
      },
      // payloads CRUS, prontos para repassar a /backend/v1/omie/ingerir.
      // Vêm no corpo para quem chama decidir: inspecionar, gravar ou descartar.
      payload: {
        pedidos: resultado.pedidos,
        clientes: resultado.clientes || [],
        notas: resultado.notas,
        despesas: resultado.despesas,
      },
    })
  },
  $apis.requireAuth(),
)
