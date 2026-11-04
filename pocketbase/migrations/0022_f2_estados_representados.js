// F2 — Passo 2h: devolve o caso `sem_vinculo` aos dados de demonstração.
//
// O QUE ACONTECEU: para fazer o aviso do importador aparecer na tela, a 0019
// mudou a observação da despesa 8800006 para "NF 5209 GNW AGENCY". Com isso ela
// deixou de ser `sem_vinculo` (virou `sugerido` com aviso) — e o estado
// "despesa sem nenhuma referência a nota" ficou SEM representação no dado.
//
// Por que isso importa: os cinco estados do vínculo existem porque cada um
// descreve uma situação real do processo. Um estado sem caso de demonstração é
// um estado que ninguém testa, ninguém vê na tela e que quebra sem aviso.
//
// Correção: dois casos, cada um no seu lugar.
//   8800006 → "servico avulso sem referencia"  → sem_vinculo (é o caso real)
//   8800003 → "NFS 5209 5210 GNW AGENCY"       → sugerido COM aviso
migrate(
  (app) => {
    const vinCol = app.findCollectionByNameOrId('despesa_notas')

    const pedidos = {}
    for (const p of app.findRecordsByFilter('pedidos', '', '', 500, 0)) {
      pedidos[p.id] = String(p.getString('cliente_nome') || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase()
    }

    const notaPorNumero = {}
    for (const n of app.findRecordsByFilter('notas_fiscais', '', '', 500, 0)) {
      const num = parseInt(String(n.get('numero_nf') || '').replace(/[^0-9]/g, ''), 10)
      if (!num) continue
      if (!notaPorNumero[num]) notaPorNumero[num] = []
      notaPorNumero[num].push(n)
    }

    const numerosDoTexto = (obs) => {
      const t = String(obs || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
      const out = []
      const prefixo = /(?:NFS|NFE|NF)\s*[:.]?\s*([0-9]{3,9})\b/g
      let m
      while ((m = prefixo.exec(t)) !== null) {
        const n = parseInt(m[1], 10)
        if (n > 0 && out.indexOf(n) < 0) out.push(n)
        const janela = t.slice(m.index + m[0].length, m.index + m[0].length + 30)
        const solto = /(?<![\d/])([0-9]{3,9})(?![\d/])/g
        let m2
        while ((m2 = solto.exec(janela)) !== null) {
          const n2 = parseInt(m2[1], 10)
          if (n2 >= 100 && out.indexOf(n2) < 0) out.push(n2)
        }
      }
      return out
    }

    // ---------- 1. restaura o caso sem vínculo ----------
    try {
      const semRef = app.findFirstRecordByFilter('despesas', 'codigo_lancamento_omie = 8800006')
      semRef.set('observacao_original', 'servico avulso sem referencia')
      app.save(semRef)

      // apaga os vínculos automáticos dela e grava sem_vinculo
      const antigos = app.findRecordsByFilter('despesa_notas', 'despesa_id = {:d}', '', 100, 0, {
        d: semRef.id,
      })
      for (const a of antigos) app.delete(a)
      const v = new Record(vinCol)
      v.set('despesa_id', semRef.id)
      v.set('estado', 'sem_vinculo')
      v.set('criterio', 'texto')
      v.set('trecho', 'servico avulso sem referencia')
      v.set('motivo', 'observação sem número de nota fiscal')
      app.save(v)
    } catch (_) {}

    // ---------- 2. o aviso do importador vai para a despesa 8800003 ----------
    try {
      const comAviso = app.findFirstRecordByFilter('despesas', 'codigo_lancamento_omie = 8800003')
      comAviso.set('observacao_original', 'NFS 5209 5210 GNW AGENCY')
      app.save(comAviso)

      const antigos = app.findRecordsByFilter('despesa_notas', 'despesa_id = {:d}', '', 100, 0, {
        d: comAviso.id,
      })
      // nunca apaga confirmação humana
      const preservar = []
      for (const a of antigos) {
        if (a.getString('estado') === 'confirmado' && a.getString('confirmado_por')) {
          preservar.push(a.getString('nota_fiscal_id'))
        } else {
          app.delete(a)
        }
      }

      const numeros = numerosDoTexto(comAviso.getString('observacao_original'))
      for (const numero of numeros) {
        const encontradas = notaPorNumero[numero] || []
        if (encontradas.length === 1 && preservar.indexOf(encontradas[0].id) >= 0) continue

        const v = new Record(vinCol)
        v.set('despesa_id', comAviso.id)
        v.set('numero_nf_citado', numero)
        v.set('criterio', 'texto')
        v.set('trecho', 'texto da observação: NF ' + numero)

        if (encontradas.length === 0) {
          v.set('estado', 'divergente')
          v.set(
            'motivo',
            'NF ' + numero + ' citada no texto da observação não existe entre as notas conhecidas',
          )
        } else {
          const nota = encontradas[0]
          v.set('nota_fiscal_id', nota.id)
          v.set('estado', 'sugerido')
          v.set(
            'motivo',
            'o nome no texto ("GNW AGENCY") difere do cliente da NF ' +
              numero +
              ' — confira antes de confirmar',
          )
        }
        app.save(v)
      }
    } catch (_) {}

    // ---------- guarda-corpo: os estados representados ----------
    const todos = app.findRecordsByFilter('despesa_notas', '', '', 500, 0)
    const tem = {}
    for (const t of todos) tem[t.getString('estado')] = true
    const faltando = []
    for (const esperado of ['sugerido', 'confirmado', 'sem_vinculo', 'indeterminado']) {
      if (!tem[esperado]) faltando.push(esperado)
    }
    if (faltando.length > 0) {
      throw new Error(
        'estados sem caso de demonstração: ' +
          faltando.join(', ') +
          ' — um estado que ninguém vê nunca é testado',
      )
    }

    // a confirmação humana continua de pé
    let confirmados = 0
    for (const t of todos) {
      if (t.getString('estado') === 'confirmado' && t.getString('confirmado_por')) confirmados++
    }
    if (confirmados === 0) {
      throw new Error(
        'a confirmação humana se perdeu — o recálculo não pode reescrever ato assinado',
      )
    }
  },
  (app) => {},
)
