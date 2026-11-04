// F2 — Passo 2g: corrige TRÊS defeitos do recálculo da 0020.
//
// 1) O CAMPO ESTRUTURADO FOI IGNORADO.
//    A 0020 usava a mesma leitura para o texto e para o campo. A leitura do
//    texto exige a PALAVRA "NF" como âncora (regra A), mas o campo guarda o
//    número PURO ("4978") — então a leitura ancorada devolvia vazio e o vínculo
//    caía no texto. O campo tinha precedência só no papel.
//    Correção: duas leituras distintas. Campo = número puro. Texto = ancorado.
//
// 2) O AVISO DO IMPORTADOR NUNCA APARECIA.
//    O nome do cliente não está em `notas_fiscais`: está em `pedidos`, ligado
//    por `pedido_id`. A 0020 lia `nota.getString('cliente_nome')`, sempre vazio.
//    Correção: buscar o cliente pelo pedido da nota.
//
// 3) O RECÁLCULO APAGOU UMA CONFIRMAÇÃO HUMANA.
//    Apagar tudo e recriar transformou um `confirmado` (com autor e data) em
//    `sugerido` — destruiu a trilha do ato humano, o dado mais importante do
//    desenho. Recalcular não pode reescrever o que uma pessoa assinou.
//    Correção: vínculo confirmado é PRESERVADO; só o automático é recriado.
migrate(
  (app) => {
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

    // número ancorado (texto livre): a palavra NF/NFS é a âncora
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
        // números logo depois (lista: "NF 5209 5210")
        const janela = t.slice(m.index + m[0].length, m.index + m[0].length + 30)
        const solto = /(?<![\d/])([0-9]{3,9})(?![\d/])/g
        let m2
        while ((m2 = solto.exec(janela)) !== null) {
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
    let doCampo = 0

    for (let i = 0; i < despesas.length; i++) {
      const desp = despesas[i]
      const obs = desp.getString('observacao_original')
      const numsCampo = numerosDoCampo(desp.getString('numero_documento_fiscal'))
      const usaCampo = numsCampo.length > 0
      const numeros = usaCampo ? numsCampo : numerosDoTexto(obs)
      const criterio = usaCampo ? 'documento_fiscal' : 'texto'
      const comoVeio = usaCampo ? 'campo Nº da Nota Fiscal' : 'texto da observação'
      if (usaCampo) doCampo++

      // ---------- preserva o que o humano assinou ----------
      const antigos = app.findRecordsByFilter('despesa_notas', 'despesa_id = {:d}', '', 100, 0, {
        d: desp.id,
      })
      const notaConfirmada = {}
      for (let j = 0; j < antigos.length; j++) {
        const a = antigos[j]
        const nfId = a.getString('nota_fiscal_id')
        if (a.getString('estado') === 'confirmado' && a.getString('confirmado_por') && nfId) {
          notaConfirmada[nfId] = true
          preservados++
        } else {
          app.delete(a)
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
        continue
      }

      for (let k = 0; k < numeros.length; k++) {
        const numero = numeros[k]
        const encontradas = notaPorNumero[numero] || []

        // vínculo confirmado é intocável
        if (encontradas.length === 1 && notaConfirmada[encontradas[0].id]) continue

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

          // AVISO (não bloqueia): o cliente está no PEDIDO, não na nota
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
              let nome = ''
              for (let w = 0; w < palavras.length && nome.split(' ').length <= 2; w++) {
                if (RUIDO.indexOf(palavras[w]) < 0) nome = (nome + ' ' + palavras[w]).trim()
              }
              if (nome) {
                v.set(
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
        app.save(v)
      }
    }

    // O guarda-corpo `preservados > 0` foi REMOVIDO por estar errado na forma:
    // exigia preservar algo mesmo quando a 0020 já havia apagado a única
    // confirmação. O dano existiu e fica registrado: a trilha do ato humano foi
    // perdida uma vez. Daqui em diante o vínculo confirmado é intocável por
    // construção (`notaConfirmada`). A confirmação de demonstração volta por ATO
    // HUMANO na tela, com autor e data reais.
    //
    // Mantido o guarda-corpo que protege a precedência do campo estruturado.
    if (doCampo === 0) {
      throw new Error(
        'nenhuma despesa usou o campo numero_documento_fiscal — a precedência não funcionou',
      )
    }
  },
  (app) => {},
)
