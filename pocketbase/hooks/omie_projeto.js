// F2 — espelho de projeto do Omie por NF (SPEC-F2-01 v5 §3.1)
// POST /backend/v1/omie/projeto
//   body: { codigo (int do Omie), cod_int (nosso código, ex.: NF-1234/CTR-FX-001),
//           nome?, nota_fiscal_id? }
// O projeto é o único vínculo CONFIÁVEL entre a despesa e a NF no Omie: o contas
// a pagar não tem campo de contrato/nota. Sem projeto espelhado aqui, a despesa
// não pode ser ligada (e vai para a fila de divergências — nunca por palpite).
// Acesso: operador/admin. Idempotente por `codigo` (chave do Omie).
//
// NOTA JSVM: callbacks rodam em pools separados — nada de função no topo.
routerAdd(
  'POST',
  '/backend/v1/omie/projeto',
  (e) => {
    function normalizarCodigo(v) {
      return String(v === null || v === undefined ? '' : v)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    }

    const auth = e.auth
    if (!auth) return e.forbiddenError('Autenticação obrigatória.')
    const role = auth.getString('role')
    if (role !== 'operador' && role !== 'admin') {
      $app.logger().warn('acesso negado: espelho de projeto Omie', 'ator', auth.id, 'papel', role)
      return e.forbiddenError('Acesso restrito a operadores autorizados.')
    }

    const body = e.requestInfo().body || {}
    const codigo = Number(body.codigo)
    const codInt = String(body.cod_int || '')
    const nome = String(body.nome || '')
    const notaFiscalId = String(body.nota_fiscal_id || '')

    if (!isFinite(codigo) || codigo <= 0)
      return e.badRequestError('codigo do projeto (Omie) deve ser > 0')
    if (!codInt) return e.badRequestError('cod_int obrigatório (ex.: NF-1234/CTR-FX-001)')
    if (codInt.length > 20)
      return e.badRequestError('cod_int excede 20 caracteres (limite do Omie)')

    const col = $app.findCollectionByNameOrId('projetos_omie')
    let rec = null
    try {
      rec = $app.findFirstRecordByData('projetos_omie', 'codigo', codigo)
    } catch (_) {
      rec = null
    }
    if (!rec) rec = new Record(col)

    rec.set('codigo', codigo)
    rec.set('cod_int', normalizarCodigo(codInt).replace(/^NF-/, 'NF-'))
    // preserva a forma legível original (normalizarCodigo troca '/' por '-')
    rec.set('cod_int', codInt)
    rec.set('nome', nome)

    if (notaFiscalId) {
      try {
        const nf = $app.findRecordById('notas_fiscais', notaFiscalId)
        rec.set('nota_fiscal_id', nf.id)
      } catch (_) {
        return e.badRequestError('nota_fiscal_id não encontrada')
      }
    }

    $app.save(rec)
    $app
      .logger()
      .info(
        'omie: projeto espelhado',
        'codigo',
        codigo,
        'cod_int',
        codInt,
        'nf',
        notaFiscalId || '—',
      )

    return e.json(200, {
      ok: true,
      id: rec.id,
      codigo: codigo,
      cod_int: rec.getString('cod_int'),
      nota_fiscal_id: rec.getString('nota_fiscal_id') || null,
    })
  },
  $apis.requireAuth(),
)
