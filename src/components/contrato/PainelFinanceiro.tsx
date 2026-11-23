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

// F2 — Painel financeiro do contrato (v0.0.112).
//
// ESCOPO REDUZIDO POR DECISÃO DE 23/11/2026.
//
// A decisão de escopo da Fase 2, item 6, diz: "Margem por contrato: oculta até
// a definição financeira ser aprovada". E a instrução de 23/11 complementa:
// "oculte o bloco de despesas e margem do painel financeiro (mostre só NFs e
// valores por moeda)".
//
// Então este painel mostra o que é DADO DE ORIGEM:
//
//   • receita faturada (soma das NFs, vinda do Omie)
//   • volume faturado (dos itens das NFs)
//   • valor contratado, por moeda, sem somar moedas diferentes
//   • a lista de NFs, com número, série, emissão, volume, valor e origem
//
// O que NÃO aparece mais:
//
//   • despesa confirmada / pendente — o bloco inteiro saiu
//   • margem em reais e em percentual
//   • a tabela de despesas ligadas às notas
//
// POR QUE SAIR E NÃO APENAS AVISAR: margem exige política de custo, câmbio,
// imposto, frete e reconhecimento. Sem essa definição aprovada pela Fortimber,
// o número é uma conta NOSSA com aparência de resultado contábil. Um aviso ao
// lado não impede alguém de citá-lo numa reunião.
//
// O serviço `financeiroContrato.ts` continua calculando despesa e margem: o
// dado existe e está correto. Quando a política financeira for aprovada, é só
// voltar a exibir — nada precisa ser recalculado.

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
          <CardTitle>Notas fiscais</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[#617169]">Carregando notas…</CardContent>
      </Card>
    )
  }

  if (!financeiro) return null

  const t = financeiro.totais
  const ct = financeiro.contratado
  const semNota = t.notaCount === 0

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Notas fiscais e valores do contrato</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Indicadores de ORIGEM: receita, volume e quantidade de notas.
              Nenhum deles é cálculo nosso — são somas do que a fonte emitiu. */}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="border rounded-lg p-3">
              <p className="text-xs text-[#617169]">Receita faturada</p>
              <p className="text-xl font-semibold">{semNota ? '—' : brl(t.receita)}</p>
              <p className="text-xs text-[#617169]">
                {semNota ? 'nenhuma nota' : `soma de ${t.notaCount} nota(s)`}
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
              <p className="text-xs text-[#617169]">Notas emitidas</p>
              <p className="text-xl font-semibold">{t.notaCount}</p>
              <p className="text-xs text-[#617169]">
                {t.notasCanceladas > 0
                  ? `${t.notasCanceladas} cancelada(s) fora da receita`
                  : 'nenhuma cancelada'}
              </p>
            </div>
          </div>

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

          {/* contratado × faturado — comparação de volume, não de dinheiro */}
          {ct.m3 != null && (
            <div className="text-sm border-t pt-3">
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

          {/* Avisos que ainda fazem sentido sem despesa: nota e volume */}
          {financeiro.avisos.filter((a) => !a.toLowerCase().includes('despesa')).length > 0 && (
            <div className="space-y-1">
              {financeiro.avisos
                .filter((a) => !a.toLowerCase().includes('despesa'))
                .map((a, i) => (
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
    </div>
  )
}

export default PainelFinanceiro
