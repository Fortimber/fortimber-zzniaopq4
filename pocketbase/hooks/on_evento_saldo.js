// F2-T01 — cálculo de saldo com várias fontes (SPEC-F2-01)
//
// O DEFEITO QUE ISTO CORRIGE
//
// A versão anterior somava a quantidade de TODOS os eventos de entrega e
// subtraía do contratado. Quando duas fontes reportam a MESMA entrega — a
// planilha de controle e o Omie, por exemplo — o valor era descontado duas
// vezes. Um contrato de 100 m³ com 50 m³ entregues reportados pelas duas fontes
// mostrava saldo 0 em vez de 50.
//
// É o defeito mais perigoso do sistema até agora, porque ele não parece
// defeito: o número aparece, é plausível, e faz alguém acreditar que o contrato
// está atendido quando metade dele ainda falta entregar.
//
// A REGRA (SPEC-F2-01 §5.4 a §5.7)
//
//   1. Soma a entrega POR FONTE e grava `fontes_resumo` = {fonte: total}.
//   2. Uma fonte só: saldo = contratado − total dessa fonte.
//   3. Duas ou mais fontes, totais IGUAIS: as fontes concordam, a entrega
//      aconteceu uma vez. saldo = contratado − esse total.
//   4. Duas ou mais fontes, totais DIFERENTES: `em_divergencia`, saldo vazio.
//      Não escolhemos qual está certa — isso é decisão humana (SPEC-F2-12) ou
//      preferência aprovada (SPEC-F2-07).
//
// O QUE NÃO MUDOU: nulo nunca vira zero; unidade incompatível deixa o item
// `nao_calculavel`; excedente aparece negativo e não trunca; cancelado não
// calcula. Essas são as regras da F1-T03 e continuam valendo.
//
// GATILHOS: criação, alteração e REMOÇÃO de evento. A remoção é o caso que
// ninguém lembra: apagar um evento tem de recalcular o item, senão o saldo
// fica desatualizado para sempre.

const TIPOS_ENTREGA = ['expedicao', 'entrega_confirmada', 'devolucao']

/**
 * Recalcula um item a partir dos eventos DELE.
 *
 * Vive no topo do arquivo porque três hooks chamam: criação, alteração e
 * remoção. Duplicar essa lógica em três lugares é como os três divergem.
 */
function recalcularSaldoDoItem(itemId) {
  if (!itemId) return
  try {
    const item = $app.findRecordById('contratos_itens', itemId)
    const eventos = $app.findRecordsByFilter(
      'contratos_eventos',
      'item_id = {:item_id}',
      '-data_evento',
      0,
      0,
      { item_id: itemId },
    )

    const qtdVigente = item.get('quantidade_vigente') // number ou null
    const unidadeItem = item.getString('unidade')

    let estado = 'calculado'
    let saldo = null
    let motivo = ''
    let porFonte = {}
    let divergenciaFontes = false

    if (item.getString('saldo_estado') === 'cancelado') {
      estado = 'cancelado'
      motivo = 'contrato cancelado'
    } else if (qtdVigente === null || (typeof qtdVigente === 'number' && isNaN(qtdVigente))) {
      estado = 'nao_calculavel'
      motivo = 'quantidade contratada ausente — não converter ausência em zero'
    } else if (unidadeItem === '') {
      estado = 'nao_calculavel'
      motivo = 'unidade desconhecida — não comparar sem unidade aprovada'
    } else {
      let incompat = 0
      let temEventoDeEntrega = false

      for (const ev of eventos) {
        const tipo = ev.getString('evento_tipo')
        if (TIPOS_ENTREGA.indexOf(tipo) === -1) continue // producao/faturamento não contam

        temEventoDeEntrega = true
        const q = ev.get('quantidade')
        const u = ev.getString('unidade')
        if (q === null || u !== unidadeItem) {
          incompat++
          continue
        }
        // SOMA POR FONTE — a chave é o campo `fonte` do evento
        const f = ev.getString('fonte') || '(sem fonte)'
        porFonte[f] = (porFonte[f] || 0) + q
      }

      if (incompat > 0) {
        estado = 'nao_calculavel'
        motivo = 'unidade incompatível ou quantidade ausente em ' + incompat + ' evento(s)'
      } else if (!temEventoDeEntrega) {
        estado = 'sem_eventos'
        motivo = 'nenhum evento de entrega reconhecido'
      } else {
        const fontes = Object.keys(porFonte)

        if (fontes.length === 1) {
          // uma fonte só: desconta o que ela reportou
          saldo = qtdVigente - porFonte[fontes[0]]
          estado = 'calculado'
          motivo = 'entrega reportada por 1 fonte: ' + fontes[0]
        } else {
          // várias fontes: comparar os totais
          const valores = fontes.map((f) => porFonte[f])
          let iguais = true
          for (let i = 1; i < valores.length; i++) {
            if (valores[i] !== valores[0]) {
              iguais = false
              break
            }
          }
          if (iguais) {
            // CONCORDAM: a entrega aconteceu UMA vez, não N vezes.
            // Descontar a soma seria contar a mesma entrega duas vezes.
            saldo = qtdVigente - valores[0]
            estado = 'calculado'
            motivo =
              fontes.length +
              ' fontes concordam com a mesma entrega (' +
              valores[0] +
              ' ' +
              unidadeItem +
              ') — contada uma vez'
          } else {
            // DISCORDAM: não escolhemos. O saldo fica vazio e o humano decide.
            estado = 'em_divergencia'
            divergenciaFontes = true
            const detalhe = fontes.map((f) => f + ': ' + porFonte[f]).join(', ')
            motivo = 'fontes conflitantes (' + detalhe + ') — saldo não calculado até resolução'
          }
        }
      }
    }

    item.set('saldo_estado', estado)
    item.set('saldo_valor', saldo)
    item.set('saldo_motivo', motivo)
    item.set('fontes_resumo', JSON.stringify(porFonte))
    item.set('divergencia_fontes', divergenciaFontes)
    item.set('saldo_calculado_em', new DateTime().string())
    $app.saveNoValidate(item)
  } catch (err) {
    $app.logger().error('saldo: falha ao recalcular item ' + itemId, 'error', String(err))
  }
}

// ---------------------------------------------------------------------------
// GATILHO 1 — criação
// ---------------------------------------------------------------------------
onRecordAfterCreateSuccess((e) => {
  recalcularSaldoDoItem(e.record.getString('item_id'))
  return e.next()
}, 'contratos_eventos')

// ---------------------------------------------------------------------------
// GATILHO 2 — alteração
//
// Se o evento MUDOU DE ITEM, os dois precisam recálculo: o antigo perdeu uma
// entrega, o novo ganhou. Recalcular só o novo deixaria o antigo com saldo
// errado para sempre.
// ---------------------------------------------------------------------------
onRecordAfterUpdateSuccess((e) => {
  const novoItem = e.record.getString('item_id')
  recalcularSaldoDoItem(novoItem)

  // `original()` é o registro antes da alteração, no PocketBase
  try {
    const antes = e.record.original()
    const itemAntigo = antes ? antes.getString('item_id') : ''
    if (itemAntigo && itemAntigo !== novoItem) {
      recalcularSaldoDoItem(itemAntigo)
    }
  } catch (err) {
    // sem `original()` nesta versão: o recálculo do novo item já aconteceu
  }
  return e.next()
}, 'contratos_eventos')

// ---------------------------------------------------------------------------
// GATILHO 3 — remoção
//
// O caso que ninguém lembra. Apagar um evento tem de devolver a quantidade ao
// saldo do item; sem isso o saldo fica permanentemente menor que o real.
// ---------------------------------------------------------------------------
onRecordAfterDeleteSuccess((e) => {
  recalcularSaldoDoItem(e.record.getString('item_id'))
  return e.next()
}, 'contratos_eventos')
