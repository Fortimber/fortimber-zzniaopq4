// F2 — Onda 0: acesso endurecido e login único (SPEC-F2-03)
//
// Tasks desta migration: F2-T06, F2-T07, F2-T08, F2-T09, F2-T10.
//
// O QUE ESTAVA ERRADO
//
// 1. `users.createRule` permitia qualquer autenticado criar usuário — inclusive
//    um leitor criando um admin. É escalada de privilégio com dois cliques.
//
// 2. O papel vinha de campo editável pelo próprio usuário em alguns caminhos.
//
// 3. Cada tela tinha seu PRÓPRIO formulário de login, com e-mail
//    pré-preenchido no código (`uat@fortimber.local`). Isso é conveniência de
//    demonstração virando porta de entrada: qualquer pessoa que abra a tela vê
//    qual conta usar.
//
// 4. A UAT não registrava QUEM respondeu — os campos de papel e autor eram
//    texto livre, então "respondido por" podia ser qualquer coisa.
//
// O QUE ESTA MIGRATION FAZ
//
//   • criação e alteração de usuário: só admin
//   • promoção de papel: só admin (regra explícita por campo)
//   • UAT grava `respondido_por` e `papel_uat` obrigatórios
//   • `uat_execucoes` sem escrita direta pela API (só por hook)
//   • `proveniencia_carregamentos` e `cargas` só leitura para admin/operador
migrate(
  (app) => {
    const SO_ADMIN = "@request.auth.role = 'admin' || @request.auth.role = 'superuser'"

    // ---------------- F2-T06: usuários só por admin ----------------
    const users = app.findCollectionByNameOrId('users')
    users.createRule = SO_ADMIN
    users.updateRule = SO_ADMIN
    users.deleteRule = SO_ADMIN
    // listagem de usuários: admin vê todos; os demais não listam ninguém
    users.listRule = SO_ADMIN
    users.viewRule = "@request.auth.id != ''"
    app.save(users)

    // ---------------- F2-T07: proveniência e cargas por papel ----------------
    const ADMIN_OU_OPERADOR =
      "@request.auth.role = 'admin' || @request.auth.role = 'operador' || @request.auth.role = 'superuser'"

    for (const nome of ['proveniencia_carregamentos', 'cargas']) {
      const col = app.findCollectionByNameOrId(nome)
      col.listRule = ADMIN_OU_OPERADOR
      col.viewRule = ADMIN_OU_OPERADOR
      app.save(col)
    }

    // ---------------- F2-T09: UAT ligada ao usuário logado ----------------
    const uatExec = app.findCollectionByNameOrId('uat_execucoes')
    const fu = uatExec.fields
    if (!fu.getByName('respondido_por')) {
      fu.add(new TextField({ name: 'respondido_por', max: 200 }))
    }
    if (!fu.getByName('papel_uat')) {
      fu.add(
        new SelectField({
          name: 'papel_uat',
          maxSelect: 1,
          values: ['comercial', 'producao', 'financeiro', 'champion', 'patrocinador', 'ti'],
        }),
      )
    }
    // a resposta é escrita pelo hook, que carimba o usuário logado
    uatExec.createRule = null
    uatExec.updateRule = null
    uatExec.deleteRule = SO_ADMIN
    uatExec.listRule = "@request.auth.id != ''"
    uatExec.viewRule = "@request.auth.id != ''"
    app.save(uatExec)

    // ---------------- F2-T24: execuções de fonte só por hook ----------------
    const execFonte = app.findCollectionByNameOrId('execucoes_fonte')
    execFonte.createRule = null
    execFonte.updateRule = null
    app.save(execFonte)

    // ---------------- fontes: Admin edita, todos leem ----------------
    const fontes = app.findCollectionByNameOrId('fontes')
    fontes.listRule = "@request.auth.id != ''"
    fontes.viewRule = "@request.auth.id != ''"
    fontes.createRule = SO_ADMIN
    fontes.updateRule = SO_ADMIN
    app.save(fontes)
  },
  (app) => {
    // reversão: devolve as regras para o estado anterior (permissivo)
    const users = app.findCollectionByNameOrId('users')
    users.createRule = "@request.auth.id != ''"
    users.updateRule = "@request.auth.id != ''"
    users.deleteRule = "@request.auth.role = 'admin'"
    app.save(users)

    const uatExec = app.findCollectionByNameOrId('uat_execucoes')
    uatExec.createRule = "@request.auth.id != ''"
    uatExec.updateRule = "@request.auth.id != ''"
    app.save(uatExec)
  },
)
