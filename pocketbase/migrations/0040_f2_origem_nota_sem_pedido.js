// F2-T38 (CA-F2-11-3) — o tipo de divergência da nota sem vínculo não existia
//
// DEFEITO REAL (23/11/2026): o hook `divergencias_detectar.js` chamava
// `registrar('nota_sem_pedido', ...)` para as 2.682 notas sem pedido. Mas
// `nota_sem_pedido` NÃO estava na lista de valores do select `origem` — o
// `$app.save` falhava e o `try/catch` engolia o erro.
//
// Resultado medido: 2.682 notas sem vínculo e **zero** divergências do tipo.
// O critério CA-F2-11-3 ("faturamento sem chave aparece na fila") não estava
// cumprido, e nada na tela dizia isso.
//
// Esta migration acrescenta o valor que faltava. Nenhuma outra mudança.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('divergencias')
    const campo = col.fields.getByName('origem')
    if (!campo) return
    const atuais = campo.values || []
    if (atuais.indexOf('nota_sem_pedido') >= 0) return
    campo.values = atuais.concat(['nota_sem_pedido'])
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('divergencias')
    const campo = col.fields.getByName('origem')
    if (!campo) return
    campo.values = (campo.values || []).filter((v) => v !== 'nota_sem_pedido')
    app.save(col)
  },
)
