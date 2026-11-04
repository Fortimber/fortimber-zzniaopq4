// F2 — LIMPEZA DE BASE (04/11/2026)
//
// POST /backend/v1/admin/limpar
// Body: { confirmar: "APAGAR", colecoes: ['contratos', ...] | omitido = todas }
//
// POR QUE UMA ROTA PRÓPRIA
//
// Apagar 1.062 pedidos pela API REST, um a um, esbarra no rate limit do
// PocketBase (~100 por rajada) e leva minutos. Uma rota roda no servidor, sem
// rate limit de cliente, e faz a mesma coisa em segundos.
//
// O QUE ELA NÃO FAZ: não apaga nada por engano. Exige
//   - papel admin (não operador, não leitor), E
//   - a palavra "APAGAR" no corpo.
//
// Duas travas deliberadas. Exclusão em massa é irreversível, e um endpoint que
// apaga tudo com um POST vazio é um acidente esperando acontecer.
routerAdd(
  'POST',
  '/backend/v1/admin/limpar',
  (e) => {
    const auth = e.auth
    const role = auth ? auth.getString('role') : ''
    // superuser também passa: é quem opera a instância
    if (role !== 'admin' && !e.hasSuperuserAuth()) {
      if (auth) $app.logger().warn('limpeza: acesso negado', 'ator', auth.id, 'papel', role)
      return e.forbiddenError('Somente administrador pode limpar a base.')
    }

    const body = e.requestInfo().body || {}
    if (String(body.confirmar || '') !== 'APAGAR') {
      return e.json(400, {
        ok: false,
        erro: 'confirmação ausente',
        acao: 'envie {"confirmar":"APAGAR"} no corpo — exclusão em massa é irreversível',
      })
    }

    // ordem: dependentes antes dos pais
    const ORDEM = [
      'contratos_valores',
      'contratos_itens',
      'contratos_eventos',
      'notas_fiscais',
      'pedidos',
      'embarques',
      'despesa_notas',
      'despesas',
      'divergencias',
      'execucoes_omie',
      'execucoes_terminal',
      'recebimentos',
      'cargas',
      'proveniencia_carregamentos',
      'contratos',
    ]

    const pedidas = Array.isArray(body.colecoes) && body.colecoes.length > 0 ? body.colecoes : ORDEM
    const relatorio = {}

    for (const nome of pedidas) {
      if (ORDEM.indexOf(nome) < 0) {
        relatorio[nome] = { erro: 'coleção não permitida nesta rota' }
        continue
      }
      let apagados = 0
      let falhas = 0
      // lotes: busca e apaga em blocos, sem segurar tudo na memória
      for (let volta = 0; volta < 200; volta++) {
        let registros = []
        try {
          registros = $app.findRecordsByFilter(nome, '', '', 200, 0)
        } catch (err) {
          relatorio[nome] = { erro: String(err).slice(0, 160) }
          break
        }
        if (registros.length === 0) break
        for (const r of registros) {
          try {
            $app.delete(r)
            apagados++
          } catch (err) {
            falhas++
          }
        }
      }
      relatorio[nome] = { apagados: apagados, falhas: falhas }
    }

    // contagem final: prova do que ficou, não o que se pretendeu apagar
    const restante = {}
    for (const nome of ORDEM) {
      try {
        restante[nome] = $app.countRecords(nome)
      } catch (err) {
        restante[nome] = null
      }
    }

    $app
      .logger()
      .info(
        'limpeza de base executada',
        'por',
        auth ? auth.id : 'superuser',
        'relatorio',
        JSON.stringify(relatorio),
      )

    return e.json(200, { ok: true, apagados: relatorio, restante: restante })
  },
  $apis.requireAuth(),
)
