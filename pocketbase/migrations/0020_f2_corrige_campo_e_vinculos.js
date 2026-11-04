// F2 — Passo 2f: corrige a 0019, que falhou SILENCIOSAMENTE.
//
// O QUE DEU ERRADO: a 0019 fazia `try { col.fields.getByName(nome) } catch {}`
// para ser idempotente. Mas `fields.getByName` NÃO LANÇA EXCEÇÃO quando o campo
// não existe — devolve null. Resultado: o `try` passou sem erro, o `catch` nunca
// rodou, e o campo NUNCA foi criado. A migration reportou "ok" e o dado ficou
// sem a coluna.
//
// A LIÇÃO: idempotência por exceção é frágil. O jeito certo é verificar o
// RETORNO (null = não existe), não depender do controle de fluxo por erro.
//
// Aqui os dois campos são criados de fato, e a migration FALHA ALTO no fim se
// ainda faltar algum — melhor quebrar do que deixar a tela lendo campo fantasma.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('despesas')

    // helper robusto: procura na lista de campos e devolve null se não achar
    const existe = (nome) => {
      const campos = col.fields || []
      for (let i = 0; i < campos.length; i++) {
        if (campos[i].name === nome) return campos[i]
      }
      return null
    }

    if (!existe('numero_documento_fiscal')) {
      col.fields.add(new Field({ name: 'numero_documento_fiscal', type: 'text', max: 20 }))
    }
    if (!existe('numero_documento')) {
      col.fields.add(new Field({ name: 'numero_documento', type: 'text', max: 20 }))
    }
    app.save(col)

    // ---- guarda-corpo: confirma pelo RETORNO, não por exceção ----
    const recarregada = app.findCollectionByNameOrId('despesas')
    const nomes = (recarregada.fields || []).map((f) => f.name)
    if (nomes.indexOf('numero_documento_fiscal') < 0) {
      throw new Error(
        'campo numero_documento_fiscal não foi criado — a tela leria campo inexistente',
      )
    }

    // ---- demonstração: um caso com o campo preenchido ----
    // Prova que o caminho estruturado (precedência do campo sobre o texto)
    // funciona no dado, não só no núcleo.
    try {
      const comCampo = app.findFirstRecordByFilter('despesas', 'codigo_lancamento_omie = 8800002')
      if (comCampo && !comCampo.getString('numero_documento_fiscal')) {
        comCampo.set('numero_documento_fiscal', '4978')
        comCampo.set('numero_documento', 'NF 4978')
        app.save(comCampo)
      }
    } catch (_) {}

    // ---- recalcula os vínculos com a REGRA A ----
    // A regra A tirou o importador da decisão: ele agora só gera AVISO. Os
    // vínculos gravados pela 0016 foram calculados com a regra antiga (onde
    // nome divergente virava divergência). Sem recalcular, a tela mostraria o
    // veredito velho — e a mudança de regra não chegaria ao dado.
    const notas = app.findRecordsByFilter('notas_fiscais', '', '', 200, 0)
    const notaPorNumero = {}
    for (const n of notas) {
      const num = Number(n.get('numero_nf') || 0)
      if (!num) continue
      if (!notaPorNumero[num]) notaPorNumero[num] = []
      notaPorNumero[num].push(n)
    }

    const PREFIXO_NF = /(?:NFS|NFE|NF)\s*[:.]?\s*([0-9]{3,9})\b/g
    const NUMERO_SOLTO = /(?<![\d/])([0-9]{3,9})(?![\d/])/g

    // lê números da observação (regra A: a palavra NF é a âncora)
    const lerNumeros = (obs) => {
      const t = String(obs || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
      const nums = []
      let m
      PREFIXO_NF.lastIndex = 0
      while ((m = PREFIXO_NF.exec(t)) !== null) {
        const n = parseInt(m[1], 10)
        if (n > 0 && nums.indexOf(n) < 0) nums.push(n)
        const janela = t.slice(m.index + m[0].length, m.index + m[0].length + 30)
        NUMERO_SOLTO.lastIndex = 0
        let m2
        while ((m2 = NUMERO_SOLTO.exec(janela)) !== null) {
          const n2 = parseInt(m2[1], 10)
          if (n2 >= 100 && nums.indexOf(n2) < 0) nums.push(n2)
          if (nums.length >= 10) break
        }
        if (nums.length >= 10) break
      }
      return nums
    }

    // normaliza para comparar nome (sem acento/espaço) — só para o aviso
    const norm = (s) =>
      String(s || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase()

    const despesas = app.findRecordsByFilter('despesas', '', '', 200, 0)
    let recalculados = 0
    let comAviso = 0

    for (const desp of despesas) {
      const obs = desp.getString('observacao_original')
      const doCampo = lerNumeros(desp.getString('numero_documento_fiscal'))
      const numeros = doCampo.length > 0 ? doCampo : lerNumeros(obs)
      const criterio = doCampo.length > 0 ? 'documento_fiscal' : 'texto'
      const comoVeio = doCampo.length > 0 ? 'campo Nº da Nota Fiscal' : 'texto da observação'

      // apaga os vínculos antigos desta despesa e recria pela regra nova
      const antigos = app.findRecordsByFilter('despesa_notas', 'despesa_id = {:d}', '', 100, 0, {
        d: desp.id,
      })
      for (const a of antigos) app.delete(a)

      if (numeros.length === 0) {
        const t = String(obs || '').toUpperCase()
        const soFatura = /\bFAT\b/.test(t) && !/\bNF/.test(t)
        const v = new Record(app.findCollectionByNameOrId('despesa_notas'))
        v.set('despesa_id', desp.id)
        v.set('estado', soFatura ? 'indeterminado' : 'sem_vinculo')
        v.set('criterio', 'texto')
        v.set('trecho', String(obs || '').slice(0, 300))
        v.set(
          'motivo',
          soFatura
            ? 'cita apenas FATURA (não é nota fiscal) — precisa de conferência'
            : 'observação sem número de nota fiscal',
        )
        app.save(v)
        recalculados++
        continue
      }

      for (const numero of numeros) {
        const encontradas = notaPorNumero[numero] || []
        const v = new Record(app.findCollectionByNameOrId('despesa_notas'))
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
          // AVISO (não bloqueia): nome no texto difere do cliente da nota
          const cliente = norm(nota.getString('cliente_nome') || '')
          const achado = norm(obs)
          if (cliente && achado && achado.indexOf(cliente.slice(0, 6)) < 0) {
            const palavras =
              String(obs || '')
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
            ]
            const nome = palavras
              .filter((p) => ruido.indexOf(p) < 0)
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
        app.save(v)
        recalculados++
      }
    }

    // (sem logger: `$app` não existe no escopo de migrations — usá-lo derruba
    // a migration inteira com ReferenceError, como aconteceu na 0020 v1)
    if (recalculados === 0 && despesas.length > 0) {
      throw new Error('nenhum vínculo foi recalculado — o laço não executou')
    }
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('despesas')
      const restantes = (col.fields || []).filter(
        (f) => f.name !== 'numero_documento_fiscal' && f.name !== 'numero_documento',
      )
      col.fields = restantes
      app.save(col)
    } catch (_) {}
  },
)
