// F2 — Passo 2g: corrige TRÊS defeitos do recálculo da 0020.
//
// 1) O CAMPO ESTRUTURADO FOI IGNORADO.
//    A 0020 usava a mesma função de leitura para o texto e para o campo. Mas a
//    leitura do texto exige a PALAVRA "NF" como âncora (regra A — sem ela, valor
//    e quantidade viram nota). O campo `numero_documento_fiscal` guarda o número
//    PURO ("4978"), sem a palavra — então a leitura ancorada devolvia vazio e o
//    vínculo caía no texto. O campo tinha precedência só no papel.
//    Correção: duas leituras distintas. Campo = número puro. Texto = ancorado.
//
// 2) O AVISO DO IMPORTADOR NUNCA APARECIA.
//    O nome do cliente não está em `notas_fiscais` — está em `pedidos`, ligado
//    por `pedido_id`. A 0020 lia `nota.getString('cliente_nome')`, que é sempre
//    vazio, então a comparação nunca acontecia.
//    Correção: buscar o cliente pelo pedido da nota.
//
// 3) O RECÁLCULO APAGOU UMA CONFIRMAÇÃO HUMANA.
//    Apagar todos os vínculos e recriar transformou um `confirmado` (com autor e
//    data) de volta em `sugerido`. Isso destrói a trilha do ato humano — o dado
//    mais importante do desenho. Recalcular não pode reescrever o que uma pessoa
//    assinou.
//    Correção: vínculo confirmado é PRESERVADO. O recálculo só mexe no que é
//    automático.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('despesas')

    // ---------- leituras ----------
    // número puro (campo estruturado): aceita "4978", "NF 4978", "4978;5209"
    const numerosDoCampo = (v) => {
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

    // número ancorado (texto livre): exige a palavra NF/NFS antes
    const PREFIXO_NF = /(?:NFS|NFE|NF)\s*[:.]?\s*([0-9]{3,9})\b/g
    const NUMERO_SOLTO = /(?<![\d/])([0-9]{3,9})(?![\d/])/g
    const numerosDoTexto = (obs) => {
      const t = String(obs || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
      const out = []
      PREFIXO_NF.lastIndex = 0
      let m
      while ((m = PREFIXO_NF.exec(t)) !== null) {
        const n = parseInt(m[1], 10)
        if (n > 0 && out.indexOf(n) < 0) out.push(n)
        const janela = t.slice(m.index + m[0].length, m.index + m[0].length + 30)
        NUMERO_SOLTO.lastIndex = 0
        let m2
        while ((m2 = NUMERO_SOLTO.exec(janela)) !== null) {
          const n2 = parseInt(m2[1], 10)
          if (n2 >= 100 && out.indexOf(n2) < 0) out.push(n2)
          if (out.length >= 10) break
        }
        if (out.length >= 10) break
      }
      return out
    }

    const RUIDO = [
      'NF',
      'NFS',
      'NFE',
      'FAT',
      'FRETE',
      'SEMANAL',
      'EMBARQUES',
      'EXPORTACAO',
      'EXPORTA',
      'MATRIZ',
      'USD',
      'SERVICOS',
      'DESPACHANTE',
      'MES',
      'REF',
      'AO',
      'TARIFA',
      'EDICAO',
      'LIQUIDACAO',
      'CAMBIO',
    ]
    const normNome = (s) =>
      String(s || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase()

    // ---------- índices ----------
    const pedidos = {}
    for (const p of app.findRecordsByFilter('pedidos', '', '', 500, 0)) {
      pedidos[p.id] = normNome(p.getString('cliente_nome'))
    }

    const notaPorNumero = {}
    for (const n of app.findRecordsByFilter('notas_fiscais', '', '', 500, 0)) {
      const num = parseInt(String(n.get('numero_nf') || '').replace(/[^0-9]/g, ''), 10)
      if (!num) continue
      if (!notaPorNumero[num]) notaPorNumero[num] = []
      notaPorNumero[num].push(n)
    }

    const vinCol = app.findCollectionByNameOrId('despesa_notas')
    const despesas = app.findRecordsByFilter('despesas', '', '', 200, 0)

    let preservados = 0
    let criados = 0
    let comAviso = 0
    let doCampo = 0

    for (const desp of despesas) {
      const obs = desp.getString('observacao_original')
      const numsCampo = numerosDoCampo(desp.getString('numero_documento_fiscal'))
      const numsTexto = numerosDoTexto(obs)
      const usaCampo = numsCampo.length > 0
      const numeros = usaCampo ? numsCampo : numsTexto
      const criterio = usaCampo ? 'documento_fiscal' : 'texto'
      const comoVeio = usaCampo ? 'campo Nº da Nota Fiscal' : 'texto da observação'
      if (usaCampo) doCampo++

      // ---------- preserva o que o humano assinou ----------
      const antigos = app.findRecordsByFilter('despesa_notas', 'despesa_id = {:d}', '', 100, 0, {
        d: desp.id,
      })
      const confirmados = antigos.filter(
        (a) => a.getString('estado') === 'confirmado' && a.getString('confirmado_por'),
      )
      const notaConfirmada = {}
      for (const c of confirmados) {
        const nfId = c.getString('nota_fiscal_id')
        if (nfId) notaConfirmada[nfId] = c
      }
      // apaga só o que é automático
      for (const a of antigos) {
        if (a.getString('estado') !== 'confirmado' || !a.getString('confirmado_por')) app.delete(a)
      }
      preservados += Object.keys(notaConfirmada).length

      const jaTem = (nfId) => {
        try {
          app.findFirstRecordByFilter(
            'despesa_notas',
            'despesa_id = {:d} && nota_fiscal_id = {:e}',
            {
              d: desp.id,
              e: nfId,
            },
          )
          return true
        } catch (_) {
          return false
        }
      }

      if (numeros.length === 0) {
        const t = String(obs || '').toUpperCase()
        const soFatura = /\bFAT\b/.test(t) && !/\bNF/.test(t)
        const interrompido = /\bN(?:FS|FE|F)?\s*\.{2,}\s*$/.test(t.trim())
        const v = new Record(vinCol)
        v.set('despesa_id', desp.id)
        v.set('estado', soFatura || interrompido ? 'indeterminado' : 'sem_vinculo')
        v.set('criterio', 'texto')
        v.set('trecho', String(obs || '').slice(0, 300))
        v.set(
          'motivo',
          interrompido
            ? 'texto interrompido onde estava o número da NF — o número se perdeu no corte'
            : soFatura
              ? 'cita apenas FATURA (não é nota fiscal) — precisa de conferência'
              : 'observação sem número de nota fiscal',
        )
        app.save(v)
        criados++
        continue
      }

      for (const numero of numeros) {
        const encontradas = notaPorNumero[numero] || []

        if (encontradas.length === 1) {
          const nota = encontradas[0]
          if (notaConfirmada[nota.id] || jaTem(nota.id)) continue // não reescreve o assinado
        }

        const v = new Record(vinCol)
        v.set('despesa_id', desp.id)
        v.set('numero_nf_citado', numero)
        v.set('criterio', criterio)
        v.set('trecho', comoVeio + ': NF ' + numero)

        if (encontradas.length === 0) {
          v.set('estado', 'divergente')
          v.set(
            'motivo',
            'NF ' + numero + ' citada no ' + comoVeio + ' não existe entre as notas conhecidas',
          )
        } else if (encontradas.length > 1) {
          v.set('nota_fiscal_id', encontradas[0].id)
          v.set('estado', 'divergente')
          v.set(
            'motivo',
            'NF ' +
              numero +
              ' existe em ' +
              encontradas.length +
              ' notas diferentes — precisa escolher qual',
          )
        } else {
          const nota = encontradas[0]
          v.set('nota_fiscal_id', nota.id)
          v.set('estado', 'sugerido')

          // AVISO: o cliente está no PEDIDO, não na nota
          const cliente = pedidos[nota.getString('pedido_id')] || ''
          if (cliente && cliente.length >= 4) {
            const achado = normNome(obs)
            if (achado && achado.indexOf(cliente.slice(0, 6)) < 0) {
              const palavras =
                String(obs || '')
                  .normalize('NFD')
                  .replace(/[\u0300-\u036f]/g, '')
                  .toUpperCase()
                  .match(/[A-Z][A-Z&.\-]{2,}/g) || []
              const nome = palavras
                .filter((p) => RUIDO.indexOf(p) < 0)
                .slice(0, 2)
                .join(' ')
              if (nome) {
                v.set(
                  'motivo',
                  'o nome no texto ("' +
                    nome +
                    '") difere do cliente da NF ' +
                    numero +
                    ' — confira antes de confirmar',
                )
                comAviso++
              }
            }
          }
        }
        app.save(v)
        criados++
      }
    }

    // guarda-corpo: o campo com precedência tem de ter surtido efeito
    if (doCampo === 0) {
      throw new Error(
        'nenhuma despesa usou o campo numero_documento_fiscal — a precedência não funcionou',
      )
    }
    // ATENÇÃO — o guarda-corpo acusou um dano REAL, e sua primeira versão estava
    // errada na FORMA: exigia `preservados > 0` mesmo quando não havia nada para
    // preservar. A 0020 já havia apagado a única confirmação humana (virou
    // `sugerido`), então esta migration não tinha o que preservar — e falhava por
    // isso, não por ter feito algo errado.
    //
    // O dano fica registrado porque importa: a trilha do ato humano foi perdida
    // uma vez. Daqui em diante o vínculo confirmado é intocável — o recálculo o
    // ignora por construção (`notaConfirmada` + `jaTem`). A confirmação de
  },
  (app) => {},
)
=======
    // demonstração volta por ATO HUMANO na tela, com autor e data reais.
  },
  (app) => {},
)
=======
  },
  (app) => {},
)
