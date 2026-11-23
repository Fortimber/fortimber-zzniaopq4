import React from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  brl,
  m3 as fmtM3,
  dataBR,
  formatarMoeda,
  type FinanceiroDoContrato,
  type ValorDoContrato,
} from '@/services/financeiroContrato'

// F2 — Painel financeiro do contrato (04/11/2026).
//
// O QUE ELE MOSTRA, E EM QUE ORDEM
//
//   1. o resultado: receita faturada, volume, despesa e margem
//   2. as NOTAS que compõem a receita (com origem: Omie ou manual)
//   3. as DESPESAS, com o elo para a nota e se alguém confirmou
//   4. a comparação contratado × faturado
//
// A REGRA DE HONESTIDADE
//
// Margem só aparece quando existe despesa CONFIRMADA por uma pessoa. Sem isso
// o número seria "receita menos o que a máquina achou que era despesa" — e
// alguém tomaria decisão com base nele.
//
// Quando não há nota, o painel diz o que fazer (rodar a coleta), em vez de
// mostrar zero como se o contrato não tivesse receita.

/**
 * MARGEM OCULTA — decisão de escopo de 23/11/2026, item 6:
 * "Margem por contrato: oculta até a definição financeira ser aprovada."
 *
 * O motivo é técnico. Margem exige política de custo, câmbio, imposto, frete e
 * reconhecimento. Sem essa definição aprovada pela Fortimber, o número que o
 * sistema calcularia seria uma conta nossa com aparência de resultado contábil.
 *
 * Receita, volume e despesa continuam visíveis: são dado de origem, não
 * cálculo nosso. O que fica oculto é o RESULTADO.
 *
 * Ao aprovar a política financeira, trocar para true.
 */
const MARGEM_LIBERADA = false

interface Props {
  financeiro: FinanceiroDoContrato | null
  carregando?: boolean
  /** valores por moeda do contrato (tabela contratos_valores) */
  valores?: ValorDoContrato[]
}

const corStatus = (s: string): string => {
  const v = s.toLowerCase()
  if (v === 'emitida' || v === 'autorizado' || v === 'pago') return 'bg-green-100 text-green-800'
  if (v === 'cancelada' || v === 'cancelado' || v === 'denegada') return 'bg-red-100 text-red-800'
  return 'bg-gray-200 text-gray-700'
}

const corOrigem = (o: 'omie' | 'manual'): string =>
  o === 'omie' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'

export const PainelFinanceiro: React.FC<Props> = ({ financeiro, carregando, valores }) => {
  if (carregando) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Financeiro</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[#617169]">Carregando notas e despesas…</CardContent>
      </Card>
    )
  }

  if (!financeiro) return null

  const t = financeiro.totais
  const ct = financeiro.contratado
  const semNota = t.notaCount === 0

  return (
    <div className="space-y-4">
      {/* ---------- resultado ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>Financeiro do contrato</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="border rounded-lg p-3">
              <p className="text-xs text-[#617169]">Receita faturada</p>
              <p className="text-xl font-semibold">{semNota ? '—' : brl(t.receita)}</p>
              <p className="text-xs text-[#617169]">
                {semNota ? 'nenhuma nota' : `${t.notaCount} nota(s)`}
              </p>
            </div>
            <div className="border rounded-lg p-3">
              <p className="text-xs text-[#617169]">Volume faturado</p>
              <p className="text-xl font-semibold">{fmtM3(t.volumeFaturado)}</p>
              <p className="text-xs text-[#617169]">
                {ct.m3 != null ? `de ${fmtM3(ct.m3)} contratados` : 'contrato sem volume'}
              </p>
            </div>
            <div className="border rounded-lg p-3">
              <p className="text-xs text-[#617169]">Despesa confirmada</p>
              <p className="text-xl font-semibold">{brl(t.despesaConfirmada)}</p>
              <p className="text-xs text-[#617169]">
                {t.despesaPendente > 0
                  ? `+ ${brl(t.despesaPendente)} aguardando confirmação`
                  : 'só o que uma pessoa confirmou'}
              </p>
            </div>
            {MARGEM_LIBERADA ? (
              <div className="border rounded-lg p-3">
                <p className="text-xs text-[#617169]">Margem</p>
                <p className="text-xl font-semibold">
                  {t.margem == null ? 'não apurada' : brl(t.margem)}
                </p>
                <p className="text-xs text-[#617169]">
                  {t.margemPercentual != null
                    ? `${t.margemPercentual}%`
                    : 'falta despesa confirmada'}
                </p>
              </div>
            ) : (
              /* DECISÃO DE ESCOPO 23/11/2026, item 6: margem oculta até a
                 definição financeira ser aprovada. No lugar dela fica o dado
                 de ORIGEM — receita e despesa, que não são cálculo nosso. */
              <div className="border rounded-lg p-3 bg-muted/30">
                <p className="text-xs text-[#617169]">Resultado</p>
                <p className="text-sm font-medium">aguardando definição</p>
                <p className="text-xs text-[#617169]">
                  margem oculta até a política financeira ser aprovada
                </p>
              </div>
            )}
          </div>

          {/* contratado × faturado */}
          {ct.m3 != null && (
            <div className="text-sm">
              <div className="flex justify-between mb-1">
                <span className="text-[#617169]">Faturado sobre contratado</span>
                <span className="font-medium">
                  {fmtM3(t.volumeFaturado)} / {fmtM3(ct.m3)}
                </span>
              </div>
              <div className="h-2 w-full rounded bg-gray-200 overflow-hidden">
                <div
                  className={`h-full ${ct.m3Excedente > 0 ? 'bg-red-500' : 'bg-[#34785A]'}`}
                  style={{ width: `${Math.min(100, Math.max(0, ct.percentualFaturado ?? 0))}%` }}
                />
              </div>
              <div className="flex justify-between mt-1 text-xs text-[#617169]">
                <span>{ct.percentualFaturado ?? 0}% faturado</span>
                <span>
                  {ct.m3Excedente > 0
                    ? `${fmtM3(ct.m3Excedente)} acima do contratado`
                    : `faltam ${fmtM3(ct.m3AFaturar)}`}
                </span>
              </div>
            </div>
          )}

          {/* Valor contratado — pode haver mais de uma moeda, e NUNCA se somam */}
          {valores && valores.length > 0 && (
            <div className="border-t pt-3">
              <p className="text-xs text-[#617169] mb-2">
                Valor contratado{valores.length > 1 ? ' (por moeda — não somadas)' : ''}
              </p>
              <div className="flex flex-wrap gap-4">
                {valores.map((v) => (
                  <div key={v.id} className="flex items-baseline gap-2">
                    <span className="text-lg font-semibold">{formatarMoeda(v.valor, v.moeda)}</span>
                    {v.preco_unitario != null && (
                      <span className="text-xs text-[#617169]">
                        {formatarMoeda(v.preco_unitario, v.moeda)}/m³
                      </span>
                    )}
                    {v.principal && valores.length > 1 && (
                      <Badge variant="outline" className="text-[10px]">
                        principal
                      </Badge>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {financeiro.avisos.length > 0 && (
            <div className="space-y-1">
              {financeiro.avisos.map((a, i) => (
                <p key={i} className="text-xs text-amber-700">
                  • {a}
                </p>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------- notas ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>
            Notas fiscais
            {!semNota && (
              <span className="ml-2 text-sm font-normal text-[#617169]">
                {t.notaCount} · {brl(t.receita)}
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {semNota ? (
            <p className="text-sm text-[#617169]">
              Nenhuma nota ligada a este contrato ainda. A nota entra quando a coleta do Omie
              encontra o pedido deste contrato — o vínculo é o número do pedido.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>NF</TableHead>
                  <TableHead>Série</TableHead>
                  <TableHead>Emissão</TableHead>
                  <TableHead className="text-right">Volume</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Origem</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {financeiro.notas.map((n) => (
                  <TableRow key={n.id}>
                    <TableCell className="font-medium">
                      {n.numero_nf}
                      {n.pedido_numero && (
                        <span className="text-xs text-[#617169] block">
                          pedido {n.pedido_numero}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">{n.serie || '—'}</TableCell>
                    <TableCell className="text-sm">{dataBR(n.data_emissao)}</TableCell>
                    <TableCell className="text-right text-sm">{fmtM3(n.volume)}</TableCell>
                    <TableCell className="text-right text-sm font-medium">{brl(n.valor)}</TableCell>
                    <TableCell>
                      <Badge className={corStatus(n.status)}>{n.status}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge className={corOrigem(n.origem)}>
                        {n.origem === 'omie' ? 'Omie' : 'manual'}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* ---------- despesas ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>
            Despesas ligadas às notas
            {t.despesaCount > 0 && (
              <span className="ml-2 text-sm font-normal text-[#617169]">
                {t.despesaCount} · confirmadas {brl(t.despesaConfirmada)}
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {t.despesaCount === 0 ? (
            <p className="text-sm text-[#617169]">
              Nenhuma despesa cita as notas deste contrato. O financeiro referencia a nota na
              observação da conta a pagar (ex.: “NF 4978 GUILLEMETTE”).
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead>Nota citada</TableHead>
                  <TableHead>Confirmada</TableHead>
                  <TableHead>Observação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {financeiro.despesas.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="text-sm">{d.tipo_projeto_despesa}</TableCell>
                    <TableCell className="text-sm">{dataBR(d.vencimento)}</TableCell>
                    <TableCell className="text-right text-sm font-medium">{brl(d.valor)}</TableCell>
                    <TableCell className="text-sm">
                      {d.nota_citada ? (
                        <span className={d.nota_encontrada ? '' : 'text-amber-700'}>
                          {d.nota_citada}
                          {!d.nota_encontrada && ' (não encontrada)'}
                        </span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge
                        className={
                          d.confirmada
                            ? 'bg-green-100 text-green-800'
                            : 'bg-amber-100 text-amber-800'
                        }
                      >
                        {d.confirmada ? 'confirmada' : 'pendente'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-[#617169] max-w-xs truncate">
                      {d.observacao_original}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default PainelFinanceiro
