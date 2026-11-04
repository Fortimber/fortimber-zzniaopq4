// F2 — Passo 2e: o campo estruturado que o financeiro ainda não usa, mas que o
// sistema precisa conhecer desde já.
//
// `numero_documento_fiscal` = "Número da Nota Fiscal associada ao lançamento"
// (aba Detalhes do Contas a Pagar, até 20 caracteres, na API do Omie).
//
// DECISÃO (Vinicius, 04/11/2026): hoje o financeiro lança e referencia a nota
// no texto da observação. Mudar isso é mudança de processo DELES. O sistema
// segue com leitura da observação (regra A) e o campo fica PREPARADO: quando
// (e se) eles passarem a preencher, o vínculo deixa de ser leitura e passa a
// ser chave, sem precisar mexer em mais nada.
//
// Por que criar o campo agora, mesmo vazio:
//  - a ingestão precisa poder guardá-lo quando o Omie devolver;
//  - o núcleo já dá precedência a ele (`lerNumeroDocumentoFiscal`);
//  - sem o campo, essa precedência existiria só no código, nunca no dado —
//    e uma capacidade que não pode ser exercitada não está pronta.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('despesas')

    // idempotente: se já existir (reaplicação), não tenta criar de novo
    try {
      col.fields.getByName('numero_documento_fiscal')
    } catch (_) {
      col.fields.add(new Field({ name: 'numero_documento_fiscal', type: 'text', max: 20 }))
    }

    // guarda de onde veio o vínculo, para auditoria e para medir a adoção do
    // campo quando eles começarem a usar
    try {
      col.fields.getByName('numero_documento')
    } catch (_) {
      col.fields.add(new Field({ name: 'numero_documento', type: 'text', max: 20 }))
    }

    app.save(col)

    // ---- demonstração: uma despesa com o campo preenchido ----
    // Serve para a tela provar que o caminho estruturado funciona hoje, mesmo
    // que na vida real a Fortimber ainda não use. Sem esse caso, a capacidade
    // ficaria só no código.
    try {
      const comCampo = app.findFirstRecordByFilter('despesas', 'codigo_lancamento_omie = 8800002')
      if (comCampo && !comCampo.getString('numero_documento_fiscal')) {
        comCampo.set('numero_documento_fiscal', '4978')
        comCampo.set('numero_documento', 'NF 4978')
        app.save(comCampo)
      }
    } catch (_) {
      /* despesa de demonstração pode não existir em outro ambiente */
    }

    // ---- e uma despesa cujo TEXTO cita importador diferente do cliente ----
    // O aviso do núcleo ("o nome no texto difere do cliente da NF") precisa
    // ter um caso real para aparecer na tela. A NF 5209 é da GUILLEMETTE;
    // aqui o texto diz outro nome de propósito, como acontece quando o
    // financeiro copia a referência de outro embarque.
    try {
      const textoDivergente = app.findFirstRecordByFilter(
        'despesas',
        'codigo_lancamento_omie = 8800006',
      )
      if (textoDivergente) {
        textoDivergente.set('observacao_original', 'NF 5209 GNW AGENCY')
        app.save(textoDivergente)
      }
    } catch (_) {}
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('despesas')
      for (const nome of ['numero_documento_fiscal', 'numero_documento']) {
        try {
          col.fields.removeByName(nome)
        } catch (_) {}
      }
      app.save(col)
    } catch (_) {}
  },
)
