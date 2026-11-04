// F2 — SUGESTÃO de contrato para pedidos sem código (04/11/2026)
//
// POST /backend/v1/faturamento/sugerir
//
// POR QUE ESTA ROTA EXISTE
//
// A investigação contra a API real mostrou que o código do contrato NÃO existe
// no Omie: em 100 pedidos, zero tinham código Fortimber. O campo "Nº do Pedido
// do Cliente" carrega o PO do importador ('PO 101-2025'), que é o uso correto
// dele. E o Omie não tem módulo de contrato (os endpoints devolvem 404).
//
// Então o vínculo é por SUGESTÃO: cliente + volume + espécie + janela.
//
// O QUE ESTA ROTA DEVOLVE: uma lista de trabalho. Ela NÃO grava vínculo.
//
// A única coisa que ela grava é a SUGESTÃO em si (para a tela mostrar e a fila
// ordenar), sempre com o score e os motivos — nunca `contrato_id`. Quem liga o
// pedido ao contrato é o humano, pela rota de confirmação que já existe.
//
// REGRA DE OURO: pedido já confirmado por humano não é re-sugerido. Sugerir de
// novo um vínculo já decidido é convidar alguém a desfazer sem perceber.
routerAdd(
  'POST',
  '/backend/v1/faturamento/sugerir',
  (e) => {
    const auth = e.auth
    const role = auth ? auth.getString('role') : ''
    if (role !== 'operador' && role !== 'admin') {
      if (auth) $app.logger().warn('sugestão: acesso negado', 'ator', auth.id, 'papel', role)
      return e.forbiddenError('Acesso restrito a operadores autorizados.')
    }

    const body = e.requestInfo().body || {}
    const limite = Number(body.limite) > 0 ? Math.min(Number(body.limite), 500) : 200
    const gravar = body.gravar !== false

    // ---------- normalização (espelha faturamento.ts) ----------
    const norm = (v) =>
      String(v == null ? '' : v)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .trim()
        .replace(/\s+/g, '')

    const num = (v) => {
      if (v == null) return null
      if (typeof v === 'number') return isFinite(v) ? v : null
      const s = String(v).trim()
      if (!s) return null
      const limpo = s.indexOf(',') >= 0 ? s.replace(/\./g, '').replace(',', '.') : s
      const n = Number(limpo)
      return isFinite(n) ? n : null
    }

    const arred = (v, c) => Math.round(v * Math.pow(10, c)) / Math.pow(10, c)

    // ---------- vocabulário (espelha mesmaEspecie) ----------
    const IGNORADAS = {
      aplainada: 1,
      aplainado: 1,
      bruta: 1,
      bruto: 1,
      serrada: 1,
      serrado: 1,
      fas: 1,
      s4s: 1,
      fsc: 1,
      fsc100: 1,
      scs: 1,
      coc: 1,
      semi: 1,
      acabada: 1,
      acabado: 1,
      seca: 1,
      seco: 1,
      madeira: 1,
      mad: 1,
      de: 1,
      da: 1,
      do: 1,
      e: 1,
    }

    const palavrasDe = (v) =>
      String(v == null ? '' : v)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((p) => p.length >= 3 && !IGNORADAS[p] && !/^\d+$/.test(p))

    // =====================================================================
    // NOME DE CLIENTE — comparar por PALAVRAS, não por igualdade
    // =====================================================================
    //
    // BUG REAL (04/11/2026, com os pedidos de exportação de Belém): o Omie grava
    // "GWW Houtimport B.V." no pedido e a planilha traz "GWW HOUTIMPORT" no
    // contrato. Comparação por igualdade normalizada dava ZERO — e eu quase
    // concluí que a empresa só vendia no mercado nacional, quando 97 dos 300
    // pedidos mais recentes eram exportação (GWW, A/S Global Timber, SELECT
    // TIMBER, Van den Berg).
    //
    // Sufixos societários não identificam a empresa: B.V., BV, LTDA, S.A., ME,
    // GMBH, INC, LLC, AG, SRL, "& CIE". Tirá-los e comparar o núcleo acerta
    // muito mais.
    const SUFIXOS = {
      bv: 1,
      b: 1,
      v: 1,
      sa: 1,
      s: 1,
      a: 1,
      ltda: 1,
      me: 1,
      epp: 1,
      eireli: 1,
      gmbh: 1,
      inc: 1,
      llc: 1,
      ag: 1,
      srl: 1,
      cie: 1,
      company: 1,
      co: 1,
      corporation: 1,
      corp: 1,
      limited: 1,
      ltd: 1,
      plc: 1,
      nv: 1,
      ab: 1,
      oy: 1,
      // partículas de nome (holandês/alemão/românico): "Van den Berg" e
      // "Berg" são a mesma empresa, e a preposição não identifica nada.
      van: 1,
      von: 1,
      den: 1,
      der: 1,
      de: 1,
      di: 1,
      da: 1,
      do: 1,
      la: 1,
      le: 1,
      del: 1,
      della: 1,
    }

    /** Núcleo do nome do cliente: palavras significativas, sem forma jurídica. */
    const nucleoCliente = (v) =>
      String(v == null ? '' : v)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((p) => p.length >= 2 && !SUFIXOS[p] && !/^\d+$/.test(p))

    /**
     * Diz se dois nomes são o mesmo cliente.
     *
     * Igualdade do núcleo, mesmas palavras em ordem diferente, ou prefixo com
     * ao menos 2 palavras ("gww agency" ⊂ "gww agency b v").
     *
     * NÃO compara por uma palavra só: "gww" casaria com "gww agency" e "gww
     * distribuidora", que são empresas diferentes do mesmo grupo. Falso
     * positivo em cliente contamina receita — pior que não sugerir.
     */
    /** Família do contrato: a parte antes de " / ". */
    const familiaDoCodigo = (codigo) => {
      const c = String(codigo == null ? '' : codigo).trim()
      const i = c.indexOf('/')
      return (i > 0 ? c.slice(0, i) : c).trim()
    }

    /** Filho é quem tem o separador de desdobramento no código. */
    const ehFilho = (codigo) => String(codigo == null ? '' : codigo).indexOf('/') >= 0

    const mesmoCliente = (a, b) => {
      const pa = nucleoCliente(a)
      const pb = nucleoCliente(b)
      if (pa.length === 0 || pb.length === 0) return false
      if (pa.join(' ') === pb.join(' ')) return true
      if (pa.slice().sort().join(' ') === pb.slice().sort().join(' ')) return true
      const menor = pa.length <= pb.length ? pa : pb
      const maior = pa.length <= pb.length ? pb : pa
      if (menor.length >= 2) {
        let prefixo = true
        for (let i = 0; i < menor.length; i++) {
          if (menor[i] !== maior[i]) {
            prefixo = false
            break
          }
        }
        if (prefixo) return true
      }
      return false
    }

    const mesmaEspecie = (a, b) => {
      const pa = palavrasDe(a)
      const pb = palavrasDe(b)
      if (pa.length === 0 || pb.length === 0) return 0
      if (pa[0] === pb[0]) {
        // gênero igual não basta: Angelim Vermelho != Angelim Amarelo
        const qa = pa[1]
        const qb = pb[1]
        if (qa && qb && qa !== qb) return 0.5
        return 1
      }
      for (let i = 0; i < pa.length; i++) {
        if (pb.indexOf(pa[i]) >= 0) return 0.5
      }
      return 0
    }

    const lerData = (v) => {
      const s = String(v == null ? '' : v).trim()
      if (!s) return null
      const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s)
      if (br) return Date.UTC(Number(br[3]), Number(br[2]) - 1, Number(br[1]))
      const t = Date.parse(s)
      return isFinite(t) ? t : null
    }

    // ---------- catálogo de contratos com o saldo real ----------
    // O saldo vem do volume contratado menos o que as notas já faturaram.
    // Sem isso, um contrato com 30 de 32 m³ já faturados pareceria ter 32
    // disponíveis e a sugestão apontaria para o contrato errado.
    let contratos = []
    try {
      contratos = $app.findRecordsByFilter('contratos', 'cancelado_em = ""', 'codigo', 2000, 0)
    } catch (err) {
      contratos = $app.findRecordsByFilter('contratos', '', 'codigo', 2000, 0)
    }

    const faturadoPorContrato = {}
    try {
      const pedidosTodos = $app.findRecordsByFilter('pedidos', 'contrato_id != ""', '', 3000, 0)
      for (const p of pedidosTodos) {
        const cid = p.getString('contrato_id')
        if (!cid) continue
        const v = num(p.get('volume_faturado'))
        if (v != null && v > 0) {
          faturadoPorContrato[cid] = (faturadoPorContrato[cid] || 0) + v
        }
      }
    } catch (err) {
      // sem pedidos ainda: o saldo é o contratado
    }

    const catalogo = []
    for (const c of contratos) {
      const m3 = num(c.get('m3_contrato'))
      const faturado = faturadoPorContrato[c.id] || 0
      catalogo.push({
        id: c.id,
        codigo: c.getString('codigo'),
        cliente: c.getString('cliente'),
        especie: c.getString('especie'),
        produto: c.getString('produto'),
        m3: m3,
        m3Faturado: faturado,
        inicio: c.getString('data_inicio'),
        fim: c.getString('prazo_fim'),
        atendido: m3 != null && m3 > 0 && faturado >= m3 - Math.max(1, m3 * 0.02),
      })
    }

    // ---------- pedidos sem vínculo ----------
    let pedidos = []
    try {
      // ARQUIVADO NÃO VOLTA.
      //
      // `sugestao_rejeitada_em` é o arquivamento: alguém olhou o pedido, viu
      // que não há contrato para ele, e decidiu não ver de novo. Sem este
      // filtro o arquivamento era DECORATIVO — o registro ficava marcado e a
      // fila continuava trazendo ele a cada rodada. (Aconteceu: 350 pedidos
      // arquivados continuaram aparecendo.)
      pedidos = $app.findRecordsByFilter(
        'pedidos',
        'contrato_id = "" && contrato_confirmado_por = "" && sugestao_rejeitada_em = ""',
        '-codigo_pedido',
        limite,
        0,
      )
    } catch (err) {
      pedidos = $app.findRecordsByFilter('pedidos', 'contrato_id = ""', '-codigo_pedido', limite, 0)
    }

    // Pesos somam 1,0, mas o PERFIL de cada sinal não é o mesmo:
    //  - cliente e espécie IDENTIFICAM (eliminam quem não é);
    //  - volume e janela CONFIRMAM (só quem passa nos dois é sugestão).
    //
    // Por isso o mínimo é 0,80 e não 0,55. Com 0,55, cliente + espécie
    // sozinhos já passavam — e "o cliente compra essa espécie" não é o mesmo
    // que "é este contrato". Numa empresa com 4 filhos do mesmo cliente e da
    // mesma espécie (o caso real TP-12223-BC), essa diferença é a diferença
    // entre sugerir e adivinhar.
    //
    // Com 0,80 exige-se cliente + espécie + pelo menos um dos dois
    // confirmadores. Sem volume E sem data, o máximo é 0,65 — e o pedido fica
    // em "sem sugestão", com o motivo, para um humano olhar.
    const PESOS = { cliente: 0.4, especie: 0.25, volume: 0.25, janela: 0.1 }
    const MINIMO = 0.8
    const EMPATE = 0.08
    const tolerancia = (m3) => Math.max(1, Math.abs(m3) * 0.02)

    const pontuar = (pedido, c) => {
      const motivos = []
      const ressalvas = []
      let score = 0

      const cliP = String(pedido.cliente || '').trim()
      const cliC = String(c.cliente || '').trim()
      if (cliP && cliC) {
        if (mesmoCliente(cliP, cliC)) {
          score += PESOS.cliente
          motivos.push('mesmo cliente (' + cliC + ')')
        } else {
          return {
            score: 0,
            motivos: motivos,
            ressalvas: ['cliente diferente: pedido "' + cliP + '", contrato "' + cliC + '"'],
            fracao: null,
            contratoId: c.id,
            codigo: c.codigo,
          }
        }
      } else {
        ressalvas.push('cliente ausente no pedido ou no contrato')
      }

      const espC = c.especie || c.produto
      const espP = pedido.descricaoProduto
      if (espC && espP) {
        const grau = mesmaEspecie(espC, espP)
        if (grau === 1) {
          score += PESOS.especie
          motivos.push('mesma espécie (' + espC + ')')
        } else if (grau === 0.5) {
          score += PESOS.especie * 0.5
          motivos.push('espécie parecida (contrato "' + espC + '", pedido "' + espP + '")')
          ressalvas.push('a espécie do pedido não é idêntica à do contrato')
        } else {
          return {
            score: 0,
            motivos: motivos,
            ressalvas: ['espécie diferente: contrato "' + espC + '", pedido "' + espP + '"'],
            fracao: null,
            contratoId: c.id,
            codigo: c.codigo,
          }
        }
      } else {
        ressalvas.push('espécie ausente no pedido ou no contrato')
      }

      const vol = num(pedido.volume)
      let fracao = null
      if (vol != null && vol > 0 && c.m3 != null && c.m3 > 0) {
        const saldo = arred(c.m3 - (c.m3Faturado || 0), 3)
        fracao = arred(vol / c.m3, 3)
        if (saldo <= 0) {
          return {
            score: 0,
            motivos: motivos,
            ressalvas: ['o contrato já está com o volume todo faturado'],
            fracao: fracao,
            contratoId: c.id,
            codigo: c.codigo,
          }
        }
        const tol = tolerancia(saldo)
        if (vol <= saldo + tol) {
          score += PESOS.volume
          if (vol < saldo - tol) {
            motivos.push(
              'volume compatível: ' +
                vol +
                ' m³ de ' +
                saldo +
                ' m³ de saldo (sobram ' +
                arred(saldo - vol, 3) +
                ' m³)',
            )
          } else {
            motivos.push('volume fecha o saldo (' + vol + ' m³ de ' + saldo + ' m³)')
          }
        } else {
          ressalvas.push(
            'o pedido é de ' + vol + ' m³ e o saldo é de ' + saldo + ' m³ — passaria do contratado',
          )
        }
      } else {
        ressalvas.push('volume ausente no pedido ou no contrato')
      }

      const dPed = lerData(pedido.data)
      const ini = lerData(c.inicio)
      const fim = lerData(c.fim)
      if (dPed !== null && (ini !== null || fim !== null)) {
        const antes = ini !== null && dPed < ini - 30 * 86400000
        const depois = fim !== null && dPed > fim + 90 * 86400000
        if (antes || depois) {
          ressalvas.push('a data do pedido está fora da janela do contrato')
        } else {
          score += PESOS.janela
          motivos.push('data do pedido dentro da janela do contrato')
        }
      }

      return {
        score: arred(score, 2),
        motivos: motivos,
        ressalvas: ressalvas,
        fracao: fracao,
        contratoId: c.id,
        codigo: c.codigo,
      }
    }

    const relatorio = {
      analisados: pedidos.length,
      comSugestao: 0,
      ambiguos: 0,
      semCandidato: 0,
      gravados: 0,
      fila: [],
      semSugestao: [],
    }

    for (const p of pedidos) {
      // O VOLUME DA SUGESTÃO É O DO PEDIDO, não o faturado.
      //
      // BUG REAL (achado pelo e2e): a primeira versão lia `volume_faturado`,
      // que é 0 num pedido recém-criado — e a sugestão então ignorava o volume
      // por completo. Resultado: um pedido de 900 m³ contra um contrato de 280
      // m³ era sugerido com 65% de confiança, porque o único sinal que faltava
      // era justamente o que diria NÃO.
      //
      // Ordem: volume do pedido; se não houver, o faturado (que em pedido já
      // processado é o que as notas somaram); e o texto livre de quantidade
      // como último recurso.
      const volPedido = num(p.get('volume_pedido'))
      const volFaturado = num(p.get('volume_faturado'))
      const volume = volPedido != null && volPedido > 0 ? volPedido : volFaturado
      const pedido = {
        id: p.id,
        codigoPedido: p.getString('numero_pedido') || String(p.get('codigo_pedido') || ''),
        cliente: p.getString('cliente_nome'),
        descricaoProduto: p.getString('descricao_produto') || '',
        volume: volume,
        data: p.getString('data_pedido') || p.getString('data_faturamento') || '',
      }

      let resultado
      if (!pedido.cliente) {
        resultado = {
          estado: 'sem_candidato',
          motivo: 'o pedido não tem cliente — sem isso não há como sugerir contrato',
          quase: [],
        }
      } else {
        const pontuados = []
        for (const c of catalogo) {
          if (c.atendido) continue
          const pt = pontuar(pedido, c)
          if (pt.score > 0) pontuados.push(pt)
        }
        pontuados.sort(
          (a, b) => b.score - a.score || String(a.codigo).localeCompare(String(b.codigo)),
        )
        const elegiveis = pontuados.filter((x) => x.score >= MINIMO)

        if (elegiveis.length === 0) {
          const melhor = pontuados[0]
          resultado = {
            estado: 'sem_candidato',
            motivo: melhor
              ? 'o melhor candidato (' +
                melhor.codigo +
                ') ficou em ' +
                Math.round(melhor.score * 100) +
                '%' +
                (melhor.ressalvas.length > 0 ? ': ' + melhor.ressalvas.join('; ') : '')
              : 'nenhum contrato tem o mesmo cliente e a mesma espécie deste pedido',
            quase: pontuados.slice(0, 3),
          }
        } else {
          const primeiro = elegiveis[0]
          const empatados = elegiveis.filter((x) => primeiro.score - x.score < EMPATE)
          if (empatados.length > 1) {
            // EMPATE GRANDE: agrupa por família (caso real: 63 contratos da
            // GWW empatados a 88%). Listar 63 é o mesmo que não listar; a mãe
            // sai da disputa quando tem filho ativo, porque o faturamento é no
            // filho.
            if (empatados.length > 3) {
              const mapaFam = {}
              for (const x of empatados) {
                const fam = familiaDoCodigo(x.codigo)
                if (!mapaFam[fam]) mapaFam[fam] = []
                mapaFam[fam].push(x)
              }
              const familiasSaida = []
              for (const fam in mapaFam) {
                const lista = mapaFam[fam]
                const temFilho = lista.some((x) => ehFilho(x.codigo))
                let filhosAtivos = 0
                for (let ci2 = 0; ci2 < catalogo.length; ci2++) {
                  const cc = catalogo[ci2]
                  if (cc.atendido) continue
                  if (ehFilho(cc.codigo) && familiaDoCodigo(cc.codigo) === fam) filhosAtivos++
                }
                let efetivos = lista
                let maeExcluida = false
                if (temFilho && filhosAtivos > 0) {
                  const so = lista.filter((x) => ehFilho(x.codigo))
                  if (so.length > 0) {
                    maeExcluida = so.length < lista.length
                    efetivos = so
                  }
                }
                let m3Total = 0
                let temM3 = true
                for (const x of efetivos) {
                  let orig = null
                  for (let ci3 = 0; ci3 < catalogo.length; ci3++) {
                    if (catalogo[ci3].id === x.contratoId) {
                      orig = catalogo[ci3]
                      break
                    }
                  }
                  if (!orig || orig.m3 == null) {
                    temM3 = false
                    break
                  }
                  m3Total += orig.m3
                }
                const melhor = efetivos.reduce((m, x) => (x.score > m ? x.score : m), 0)
                familiasSaida.push({
                  familia: fam,
                  candidatos: efetivos
                    .slice()
                    .sort((a, b) => b.score - a.score || (a.codigo < b.codigo ? -1 : 1)),
                  melhorScore: melhor,
                  m3Total: temM3 ? Math.round(m3Total * 1000) / 1000 : null,
                  maeDisputando: efetivos.some((x) => !ehFilho(x.codigo)),
                  maeExcluida: maeExcluida,
                })
              }
              familiasSaida.sort(
                (a, b) => b.melhorScore - a.melhorScore || (a.familia < b.familia ? -1 : 1),
              )

              let orientacao
              if (familiasSaida.length === 1) {
                const f0 = familiasSaida[0]
                orientacao =
                  f0.candidatos.length === 1
                    ? 'Só um contrato compatível: ' +
                      f0.candidatos[0].codigo +
                      '. Confirme se é esse.'
                    : 'Todos os candidatos são da família ' +
                      f0.familia +
                      ' (' +
                      f0.candidatos.length +
                      ' contratos). Escolha qual filho produziu esta carga.'
              } else {
                orientacao =
                  familiasSaida.length +
                  ' famílias compatíveis. Escolha primeiro a família ' +
                  '(o contrato mãe) e depois o filho que produziu esta carga.'
              }

              resultado = {
                estado: 'ambiguo',
                candidatos: empatados.slice(0, 12),
                familias: familiasSaida,
                orientacao: orientacao,
                motivo:
                  empatados.length +
                  ' contrato(s) praticamente empatado(s) a ' +
                  Math.round((empatados[0].score || 0) * 100) +
                  '% em ' +
                  familiasSaida.length +
                  ' família(s). Escolha a família e depois o filho',
              }
            } else {
              resultado = {
                estado: 'ambiguo',
                candidatos: empatados.slice(0, 5),
                motivo:
                  empatados.length +
                  ' contrato(s) praticamente empatado(s) (' +
                  empatados
                    .map((x) => x.codigo + ': ' + Math.round(x.score * 100) + '%')
                    .join(', ') +
                  ') — escolha qual é o certo',
              }
            }
          } else {
            resultado = { estado: 'sugestao', candidato: primeiro, outros: elegiveis.slice(1, 4) }
          }
        }
      }

      // ---------- grava só a SUGESTÃO, nunca o vínculo ----------
      if (resultado.estado === 'sugestao') {
        relatorio.comSugestao++
        const c = resultado.candidato
        if (gravar) {
          try {
            p.set('sugestao_contrato_id', c.contratoId)
            p.set('sugestao_score', c.score)
            p.set(
              'sugestao_motivo',
              (
                c.motivos.join('; ') +
                (c.ressalvas.length > 0 ? ' | atenção: ' + c.ressalvas.join('; ') : '')
              ).slice(0, 500),
            )
            p.set('sugestao_em', new Date().toISOString().replace('T', ' '))
            $app.save(p)
            relatorio.gravados++
          } catch (err) {
            // se os campos não existirem ainda, não quebra a sugestão
            relatorio.erroGravacao = String(err).slice(0, 200)
          }
        }
        relatorio.fila.push({
          pedidoId: p.id,
          numeroPedido: pedido.codigoPedido,
          cliente: pedido.cliente,
          volume: pedido.volume,
          contratoSugerido: c.codigo,
          contratoId: c.contratoId,
          score: c.score,
          confianca: Math.round(c.score * 100),
          motivos: c.motivos,
          ressalvas: c.ressalvas,
        })
      } else if (resultado.estado === 'ambiguo') {
        relatorio.ambiguos++
        // ESPELHO do objeto que vai para a fila: precisa levar `familias` e
        // `orientacao`, senão a tela recebe só o motivo e não consegue montar
        // o desempate em dois passos (63 opções viram 10 famílias).
        const itemAmbiguo = {
          pedidoId: p.id,
          numeroPedido: pedido.codigoPedido,
          cliente: pedido.cliente,
          volume: pedido.volume,
          estado: 'ambiguo',
          motivo: resultado.motivo,
          candidatos: (resultado.candidatos || []).map((x) => ({
            codigo: x.codigo,
            contratoId: x.contratoId,
            score: x.score,
          })),
        }
        if (resultado.familias) itemAmbiguo.familias = resultado.familias
        if (resultado.orientacao) itemAmbiguo.orientacao = resultado.orientacao
        relatorio.fila.push(itemAmbiguo)
      } else {
        relatorio.semCandidato++
        relatorio.semSugestao.push({
          pedidoId: p.id,
          numeroPedido: pedido.codigoPedido,
          cliente: pedido.cliente,
          motivo: resultado.motivo,
        })
      }
    }

    // ordena a fila por confiança: o que é certo primeiro, dúvida depois
    relatorio.fila.sort((a, b) => (b.score || 0) - (a.score || 0))

    return e.json(200, {
      ok: true,
      regra: 'cliente + volume + espécie + janela — sugestão, nunca vínculo',
      catalogo: catalogo.length,
      relatorio: relatorio,
    })
  },
  $apis.requireAuth(),
)
