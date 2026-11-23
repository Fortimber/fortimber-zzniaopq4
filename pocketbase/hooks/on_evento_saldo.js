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
// É o defeito mais perigoso do sistema até agora, porque não parece defeito: o
// número aparece, é plausível, e faz alguém acreditar que o contrato está
// atendido quando metade dele ainda falta entregar.
//
// A REGRA (SPEC-F2-01 §5.4 a §5.7)
//
//   1. Soma a entrega POR FONTE e grava `fontes_resumo` = {fonte: total}.
//   2. Uma fonte só: saldo = contratado − total dessa fonte.
//   3. Duas ou mais fontes com totais IGUAIS: as fontes concordam, a entrega
//      aconteceu UMA vez. saldo = contratado − esse total.
//   4. Duas ou mais fontes com totais DIFERENTES: `em_divergencia`, saldo vazio.
//      Não escolhemos qual está certa — é decisão humana (F2-12) ou preferência
//      aprovada (F2-07).
//
// O QUE NÃO MUDOU: nulo nunca vira zero; unidade incompatível deixa o item
// `nao_calculavel`; excedente aparece negativo e não trunca.
//
// GATILHOS: criação, alteração e REMOÇÃO. A remoção é o caso que ninguém lembra
// — apagar um evento tem de devolver a quantidade ao saldo.
//
// NOTA TÉCNICA (custou uma versão): o PocketBase executa cada callback num pool
// de VM separado, então uma função declarada no topo do arquivo NÃO existe em
// tempo de execução dentro do handler — dá ReferenceError. Toda a lógica é
// inline nos três callbacks. Duplicar é o preço de funcionar aqui; a regra está
// escrita uma vez neste comentário e repetida nos três, e é curta o bastante
// para não divergir.

const entregaDeSaldosInline = true // marcador: ver comentário acima

// ---------------------------------------------------------------------------
// GATILHO 1 — criação do evento
// ---------------------------------------------------------------------------
onRecordAfterCreateSuccess((e) => {
  const itemId = e.record.getString('item_id')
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

    const TIPOS_ENTREGA = ['expedicao', 'entrega_confirmada', 'devolucao']
    const qtdVigente = item.get('quantidade_vigente')
    const unidadeItem = item.getString('unidade')

    let estado = 'calculado'
    let saldo = null
    let motivo = ''
    const porFonte = {}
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
      let temEntrega = false
      for (const ev of eventos) {
        if (TIPOS_ENTREGA.indexOf(ev.getString('evento_tipo')) === -1) continue
        temEntrega = true
        const q = ev.get('quantidade')
        if (q === null || ev.getString('unidade') !== unidadeItem) {
          incompat++
          continue
        }
        const f = ev.getString('fonte') || '(sem fonte)'
        porFonte[f] = (porFonte[f] || 0) + q
      }

      if (incompat > 0) {
        estado = 'nao_calculavel'
        motivo = 'unidade incompatível ou quantidade ausente em ' + incompat + ' evento(s)'
      } else if (!temEntrega) {
        estado = 'sem_eventos'
        motivo = 'nenhum evento de entrega reconhecido'
      } else {
        const fontes = Object.keys(porFonte)
        if (fontes.length === 1) {
          saldo = qtdVigente - porFonte[fontes[0]]
          motivo = 'entrega reportada por 1 fonte: ' + fontes[0]
        } else {
          const valores = fontes.map((f) => porFonte[f])
          let iguais = true
          for (let i = 1; i < valores.length; i++) {
            if (valores[i] !== valores[0]) {
              iguais = false
              break
            }
          }
          if (iguais) {
            // concordam: a entrega aconteceu UMA vez, não N
            saldo = qtdVigente - valores[0]
            motivo =
              fontes.length +
              ' fontes concordam com a mesma entrega (' +
              valores[0] +
              ' ' +
              unidadeItem +
              ') — contada uma vez'
          } else {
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
  return e.next()
}, 'contratos_eventos')

// ---------------------------------------------------------------------------
// GATILHO 2 — alteração do evento
//
// Se o evento mudou de item, os DOIS precisam recálculo: o antigo perdeu uma
// entrega, o novo ganhou. Recalcular só o novo deixaria o antigo errado para
// sempre.
// ---------------------------------------------------------------------------
onRecordAfterUpdateSuccess((e) => {
  const novoItemId = e.record.getString('item_id')
  // `original()` guarda o registro antes da alteração; pode não existir em
  // todas as versões, por isso o try.
  let itemAntigoId = ''
  try {
    const antes = e.record.original()
    if (antes) itemAntigoId = antes.getString('item_id')
  } catch (err) {
    itemAntigoId = ''
  }

  const alvos = []
  if (novoItemId) alvos.push(novoItemId)
  if (itemAntigoId && itemAntigoId !== novoItemId) alvos.push(itemAntigoId)

  for (const itemId of alvos) {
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

      const TIPOS_ENTREGA = ['expedicao', 'entrega_confirmada', 'devolucao']
      const qtdVigente = item.get('quantidade_vigente')
      const unidadeItem = item.getString('unidade')

      let estado = 'calculado'
      let saldo = null
      let motivo = ''
      const porFonte = {}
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
        let temEntrega = false
        for (const ev of eventos) {
          if (TIPOS_ENTREGA.indexOf(ev.getString('evento_tipo')) === -1) continue
          temEntrega = true
          const q = ev.get('quantidade')
          if (q === null || ev.getString('unidade') !== unidadeItem) {
            incompat++
            continue
          }
          const f = ev.getString('fonte') || '(sem fonte)'
          porFonte[f] = (porFonte[f] || 0) + q
        }

        if (incompat > 0) {
          estado = 'nao_calculavel'
          motivo = 'unidade incompatível ou quantidade ausente em ' + incompat + ' evento(s)'
        } else if (!temEntrega) {
          estado = 'sem_eventos'
          motivo = 'nenhum evento de entrega reconhecido'
        } else {
          const fontes = Object.keys(porFonte)
          if (fontes.length === 1) {
            saldo = qtdVigente - porFonte[fontes[0]]
            motivo = 'entrega reportada por 1 fonte: ' + fontes[0]
          } else {
            const valores = fontes.map((f) => porFonte[f])
            let iguais = true
            for (let i = 1; i < valores.length; i++) {
              if (valores[i] !== valores[0]) {
                iguais = false
                break
              }
            }
            if (iguais) {
              saldo = qtdVigente - valores[0]
              motivo =
                fontes.length +
                ' fontes concordam com a mesma entrega (' +
                valores[0] +
                ' ' +
                unidadeItem +
                ') — contada uma vez'
            } else {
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
  return e.next()
}, 'contratos_eventos')

// ---------------------------------------------------------------------------
// GATILHO 3 — remoção do evento
//
// O caso esquecido: apagar um evento tem de devolver a quantidade ao saldo.
// ---------------------------------------------------------------------------
onRecordAfterDeleteSuccess((e) => {
  const itemId = e.record.getString('item_id')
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

    const TIPOS_ENTREGA = ['expedicao', 'entrega_confirmada', 'devolucao']
    const qtdVigente = item.get('quantidade_vigente')
    const unidadeItem = item.getString('unidade')

    let estado = 'calculado'
    let saldo = null
    let motivo = ''
    const porFonte = {}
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
      let temEntrega = false
      for (const ev of eventos) {
        if (TIPOS_ENTREGA.indexOf(ev.getString('evento_tipo')) === -1) continue
        temEntrega = true
        const q = ev.get('quantidade')
        if (q === null || ev.getString('unidade') !== unidadeItem) {
          incompat++
          continue
        }
        const f = ev.getString('fonte') || '(sem fonte)'
        porFonte[f] = (porFonte[f] || 0) + q
      }

      if (incompat > 0) {
        estado = 'nao_calculavel'
        motivo = 'unidade incompatível ou quantidade ausente em ' + incompat + ' evento(s)'
      } else if (!temEntrega) {
        estado = 'sem_eventos'
        motivo = 'nenhum evento de entrega reconhecido'
      } else {
        const fontes = Object.keys(porFonte)
        if (fontes.length === 1) {
          saldo = qtdVigente - porFonte[fontes[0]]
          motivo = 'entrega reportada por 1 fonte: ' + fontes[0]
        } else {
          const valores = fontes.map((f) => porFonte[f])
          let iguais = true
          for (let i = 1; i < valores.length; i++) {
            if (valores[i] !== valores[0]) {
              iguais = false
              break
            }
          }
          if (iguais) {
            saldo = qtdVigente - valores[0]
            motivo =
              fontes.length +
              ' fontes concordam com a mesma entrega (' +
              valores[0] +
              ' ' +
              unidadeItem +
              ') — contada uma vez'
          } else {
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
  return e.next()
}, 'contratos_eventos')
