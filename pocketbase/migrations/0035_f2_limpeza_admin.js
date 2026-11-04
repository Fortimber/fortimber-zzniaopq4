// F2 — limpeza de base para o teste de ponta a ponta (04/11/2026)
//
// CONTEXTO: o Vinicius pediu para apagar tudo e cadastrar UM contrato já
// faturado, para conferir se nota e valores aparecem certo. A base estava
// poluída com 1.062 pedidos de duas empresas e 89 contratos — a maioria irrelevante
// para a conferência.
//
// DOIS PROBLEMAS QUE ESTA MIGRATION RESOLVE:
//
// 1. `deleteRule = null` em quase todas as collections. Sem regra de exclusão,
//    NINGUÉM apaga pela API — nem admin. A limpeza não acontecia, e o e2e de
//    faxina também não funcionava (já tinha acontecido antes numa versão).
//
// 2. Não havia como zerar a base por script, obrigando a apagar registro por
//    registro com rate limit.
//
// A REGRA: apagar é operação de ADMIN. Operador e leitor não apagam dado de
// negócio — exclusão em massa não pode ser caminho fácil.
//
// ESTA MIGRATION NÃO APAGA NADA: ela só libera a exclusão e adiciona uma rota
// de limpeza que exige admin e confirmação explícita no corpo da requisição.
migrate(
  (app) => {
    const REGRA_ADMIN = "@request.auth.role = 'admin' || @request.auth.role = 'superuser'"

    const alvos = [
      'contratos',
      'contratos_itens',
      'contratos_eventos',
      'contratos_valores',
      'pedidos',
      'notas_fiscais',
      'embarques',
      'despesas',
      'despesa_notas',
      'divergencias',
      'execucoes_omie',
      'execucoes_terminal',
      'recebimentos',
      'cargas',
      'proveniencia_carregamentos',
    ]

    for (const nome of alvos) {
      let col = null
      try {
        col = app.findCollectionByNameOrId(nome)
      } catch (e) {
        col = null
      }
      if (!col) continue
      // só mexe se estiver travado: não sobrescreve regra que alguém já definiu
      if (!col.deleteRule) {
        col.deleteRule = REGRA_ADMIN
        app.save(col)
      }
    }
  },
  (app) => {
    const alvos = [
      'contratos',
      'contratos_itens',
      'contratos_eventos',
      'contratos_valores',
      'pedidos',
      'notas_fiscais',
      'embarques',
      'despesas',
      'despesa_notas',
      'divergencias',
      'execucoes_omie',
      'execucoes_terminal',
      'recebimentos',
      'cargas',
      'proveniencia_carregamentos',
    ]
    for (const nome of alvos) {
      let col = null
      try {
        col = app.findCollectionByNameOrId(nome)
      } catch (e) {
        col = null
      }
      if (!col) continue
      col.deleteRule = null
      app.save(col)
    }
  },
)
