// F2 — Passo 2d: a FILA DE CONFIRMAÇÃO não funcionava.
//
// Sintoma: PATCH em despesa_notas devolvia 403 para o usuário admin.
// Causa: a 0015 criou a collection com updateRule = null, ou seja "só
// superuser". Mas confirmar um vínculo é exatamente o ato HUMANO que o desenho
// exige — se ninguém pode gravar, a fila é decorativa e a margem nunca sai de
// "não apurada".
//
// Regra nova (espelha a matriz de papéis da F1-T06):
//   leitura  → qualquer autenticado (a diretoria precisa ver)
//   escrita  → operador e admin (leitor não confirma nada)
//
// O create/delete continuam bloqueados: vínculo nasce da ingestão (hook), não
// da mão do usuário.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('despesa_notas')
    col.listRule = "@request.auth.id != ''"
    col.viewRule = "@request.auth.id != ''"
    col.updateRule =
      "@request.auth.id != '' && (@request.auth.role = 'operador' || @request.auth.role = 'admin')"
    col.createRule = null
    col.deleteRule = null
    app.save(col)
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('despesa_notas')
      col.updateRule = null
      app.save(col)
    } catch (_) {}
  },
)
