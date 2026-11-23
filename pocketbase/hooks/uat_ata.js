// F2-T08 — exportação da ata da UAT por requisição autenticada (SPEC-F2-03)
//
// GET /backend/v1/uat/ata
//
// O DEFEITO QUE ISTO CORRIGE
//
// A versão anterior servia a ata por URL com token na query string
// (`?token=...`). Isso vaza credencial em três lugares que ninguém controla:
// histórico do navegador, log de proxy e cabeçalho Referer quando a página
// carrega qualquer recurso externo. Um token em URL é um token que já vazou.
//
// Agora: a rota exige o cabeçalho Authorization (Bearer) e RECUSA chamada sem
// ele — inclusive a que traz token na query. O download acontece com a mesma
// sessão que a pessoa já usa no sistema.
//
// O QUE A ATA CONTÉM
//
// Uma linha por cenário × papel respondido, com:
//   • o cenário e o papel que respondeu
//   • o resultado (aprovado/reprovado/pendente)
//   • o que foi observado e a evidência
//   • QUEM respondeu (nome + e-mail + id), carimbado pelo hook de resposta
//
// A ordem é por cenário e depois por papel, para a leitura ser estável entre
// exportações — ata que muda de ordem a cada download não serve de registro.
routerAdd(
  'GET',
  '/backend/v1/uat/ata',
  (e) => {
    const auth = e.auth
    if (!auth) {
      return e.forbiddenError('Autenticação obrigatória (cabeçalho Authorization).')
    }

    // Aceita filtro por execução/ciclo, para a ata de uma rodada específica
    const q = e.requestInfo().query || {}
    const ciclo = String(q.ciclo || '').trim()

    let registros
    try {
      registros = $app.findRecordsByFilter(
        'uat_execucoes',
        ciclo ? 'ciclo = {:c}' : '',
        'cenario_id,papel',
        2000,
        0,
        ciclo ? { c: ciclo } : {},
      )
    } catch (err) {
      return e.json(500, {
        ok: false,
        erro: 'falha ao ler as respostas: ' + String(err).slice(0, 200),
      })
    }

    const limpar = (v) =>
      String(v == null ? '' : v)
        .replace(/\|/g, '/')
        .replace(/\r?\n/g, ' ')
        .trim()

    const linhas = []
    linhas.push(
      [
        'cenario_id',
        'papel',
        'resultado',
        'representante',
        'respondido_por',
        'observado',
        'evidencia',
        'observacao',
        'atualizado_em',
      ].join('|'),
    )

    let aprovados = 0
    let reprovados = 0
    let pendentes = 0

    for (const r of registros) {
      const resultado = r.getString('resultado')
      if (resultado === 'aprovado') aprovados++
      else if (resultado === 'reprovado') reprovados++
      else pendentes++

      linhas.push(
        [
          limpar(r.getString('cenario_id')),
          limpar(r.getString('papel')),
          limpar(resultado),
          limpar(r.getString('representante')),
          limpar(r.getString('respondido_por')),
          limpar(r.getString('observado')),
          limpar(r.getString('evidencia')),
          limpar(r.getString('observacao')),
          limpar(r.getString('updated')),
        ].join('|'),
      )
    }

    // Rodapé com o resumo: uma ata sem total obriga quem lê a contar na mão.
    linhas.push('')
    linhas.push('# resumo')
    linhas.push('# cenarios respondidos: ' + registros.length)
    linhas.push('# aprovados: ' + aprovados)
    linhas.push('# reprovados: ' + reprovados)
    linhas.push('# pendentes: ' + pendentes)
    linhas.push('# exportado_por: ' + String(auth.getString('email') || auth.id))
    linhas.push('# exportado_em: ' + new DateTime().string())

    const corpo = linhas.join('\n')

    $app.logger().info('uat: ata exportada', 'ator', auth.id, 'registros', registros.length)

    // Content-Disposition força o download com nome datado, para duas atas de
    // ciclos diferentes não se sobrescreverem no computador de quem baixou.
    const nome = 'ata-uat-' + new DateTime().string().slice(0, 10) + '.csv'
    return e.blob(200, 'text/csv; charset=utf-8', corpo, {
      'Content-Disposition': 'attachment; filename="' + nome + '"',
      'Cache-Control': 'no-store',
    })
  },
  // A REGRA QUE IMPORTA: exige o cabeçalho. Token na query não autentica aqui,
  // porque `requireAuth` lê só o header Authorization.
  $apis.requireAuth(),
)
