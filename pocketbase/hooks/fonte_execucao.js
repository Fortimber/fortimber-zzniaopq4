// F2-T24 — registro de execução de fonte (SPEC-F2-08)
//
// POST /backend/v1/fontes/registrar-execucao
// Body: { fonte, tipo, iniciado_em, terminado_em, resultado, lidos, aceitos,
//         rejeitados, checksum, extraido_em, erro }
//
// POR QUE ESTA ROTA EXISTE
//
// A tela Fontes precisa provar que a sincronização aconteceu. Hoje o coletor do
// Omie grava em `execucoes_omie` e a carga CSV em `cargas` — dois registros com
// campos diferentes, e nenhum dos dois serve para a pergunta "esta fonte está
// em dia?".
//
// `execucoes_fonte` normaliza isso: uma linha por execução, com o mesmo formato
// para qualquer fonte. É o que permite a tela comparar Omie com CSV.
//
// QUEM PODE CHAMAR: operador e admin. A escrita direta na collection está
// bloqueada (createRule null) — a execução só nasce por aqui, com o autor
// carimbado pelo servidor. Registro de execução que a pessoa pode forjar não
// prova nada.
routerAdd(
  'POST',
  '/backend/v1/fontes/registrar-execucao',
  (e) => {
    const auth = e.auth
    const role = auth ? auth.getString('role') : ''
    if (role !== 'operador' && role !== 'admin') {
      return e.forbiddenError('Acesso restrito a operadores autorizados.')
    }

    const body = e.requestInfo().body || {}
    const fonte = String(body.fonte || '').trim()
    if (!fonte) return e.badRequestError('fonte é obrigatória')

    const tipo = ['sincronizacao', 'carga_arquivo', 'manual'].indexOf(String(body.tipo))
    if (tipo < 0) return e.badRequestError('tipo inválido')

    const resultado = ['ok', 'erro', 'parcial'].indexOf(String(body.resultado))
    if (resultado < 0) return e.badRequestError('resultado inválido')

    const num = (v) => {
      if (v == null) return null
      const n = Number(v)
      return isFinite(n) ? n : null
    }
    const data = (v) => {
      const s = String(v == null ? '' : v).trim()
      if (!s) return ''
      const t = Date.parse(s)
      // data ilegível vira vazio — não gravar Invalid Date no banco
      return isFinite(t) ? new Date(t).toISOString().replace('T', ' ') : ''
    }

    const rec = new Record($app.findCollectionByNameOrId('execucoes_fonte'))
    rec.set('fonte', fonte.slice(0, 120))
    rec.set('tipo', String(body.tipo))
    rec.set('resultado', String(body.resultado))
    if (data(body.iniciado_em)) rec.set('iniciado_em', data(body.iniciado_em))
    if (data(body.terminado_em)) rec.set('terminado_em', data(body.terminado_em))
    if (data(body.extraido_em)) rec.set('extraido_em', data(body.extraido_em))
    const lidos = num(body.lidos)
    if (lidos !== null) rec.set('registros_lidos', lidos)
    const aceitos = num(body.aceitos)
    if (aceitos !== null) rec.set('registros_aceitos', aceitos)
    const rej = num(body.rejeitados)
    if (rejeitados !== null && rej !== null) rec.set('registros_rejeitados', rej)
    const checksum = String(body.checksum || '').trim()
    if (checksum) rec.set('checksum', checksum.slice(0, 100))
    const erro = String(body.erro || '').trim()
    if (erro) rec.set('erro', erro.slice(0, 1000))
    $app.save(rec)

    // `ultimo_sucesso` na fonte: só avança quando o resultado é ok. Uma falha
    // não apaga o último sucesso conhecido — a tela precisa das duas datas para
    // distinguir "nunca funcionou" de "funcionou e agora falha".
    if (String(body.resultado) === 'ok') {
      try {
        const f = $app.findFirstRecordByFilter('fontes', 'nome = {:n}', { n: fonte })
        f.set('ultimo_sucesso', new DateTime().string())
        $app.save(f)
      } catch (_) {
        // fonte não cadastrada no catálogo: o registro da execução já vale
      }
    }

    return e.json(200, { ok: true, id: rec.id })
  },
  $apis.requireAuth(),
)
