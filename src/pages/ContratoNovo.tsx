import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { criarContrato, sugerirCodigoContrato, type ValorContrato } from '@/services/contratos'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Loader2, Plus, Trash2 } from 'lucide-react'

// Formulário de CADASTRO de contrato — a caixa "cadastrado" do fluxo.
//
// É a peça que tira a planilha do posto de pilar: até aqui, contrato entrava
// por carga CSV. As seções seguem o fluxo real (draw.io): dados comerciais →
// aprovação → valores.
//
// MULTI-MOEDA: o contrato pode ter valor em mais de uma moeda ao mesmo tempo
// (exportam em dólar E euro). Uma moeda por linha, e a tela NUNCA soma moedas
// diferentes — mostra cada total separado.

const MOEDAS = ['USD', 'EUR', 'BRL', 'GBP', 'CNY', 'JPY'] as const
type Moeda = (typeof MOEDAS)[number]

const SIMBOLO: Record<Moeda, string> = {
  USD: 'US$',
  EUR: '€',
  BRL: 'R$',
  GBP: '£',
  CNY: '¥',
  JPY: '¥',
}

const NOME: Record<Moeda, string> = {
  USD: 'Dólar americano',
  EUR: 'Euro',
  BRL: 'Real',
  GBP: 'Libra',
  CNY: 'Yuan',
  JPY: 'Iene',
}

const fmt = (v: number | null | undefined, moeda: Moeda) =>
  v == null || !isFinite(Number(v))
    ? '—'
    : SIMBOLO[moeda] +
      ' ' +
      Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

interface LinhaValor {
  moeda: Moeda
  valor: string
  preco: string
  taxa: string
  principal: boolean
}

const linhaVazia = (moeda: Moeda = 'USD', principal = false): LinhaValor => ({
  moeda,
  valor: '',
  preco: '',
  taxa: '',
  principal,
})

export const ContratoNovo: React.FC = () => {
  const navigate = useNavigate()
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  // comerciais
  const [codigo, setCodigo] = useState('')
  const [cliente, setCliente] = useState('')
  const [importador, setImportador] = useState('')
  const [representante, setRepresentante] = useState('')
  const [local, setLocal] = useState('BELÉM')
  const [especie, setEspecie] = useState('')
  const [produto, setProduto] = useState('Serrada')
  const [mercado, setMercado] = useState('internacional')
  const [m3, setM3] = useState('')
  const [containers, setContainers] = useState('')
  const [certificacao, setCertificacao] = useState('FSC')
  const [cites, setCites] = useState('NAO_CITES')
  const [dataInicio, setDataInicio] = useState('')
  const [prazoFim, setPrazoFim] = useState('')
  const [observacao, setObservacao] = useState('')

  // multi-moeda
  const [valores, setValores] = useState<LinhaValor[]>([linhaVazia('USD', true)])

  const sugerir = async () => {
    try {
      setCodigo(await sugerirCodigoContrato('IK'))
      setAviso('Código sugerido na sequência do ano. Ajuste se o contrato já tem número.')
    } catch (e) {
      setErro('Não foi possível sugerir o código: ' + (e as Error).message)
    }
  }

  const setLinha = (i: number, campo: keyof LinhaValor, v: string | boolean) => {
    setValores((ls) => ls.map((l, idx) => (idx === i ? { ...l, [campo]: v } : l)))
  }

  const marcarPrincipal = (i: number) => {
    // só uma principal: marcar uma desmarca as outras
    setValores((ls) => ls.map((l, idx) => ({ ...l, principal: idx === i })))
  }

  /**
   * Adiciona uma linha de moeda livre.
   *
   * USA ATUALIZAÇÃO FUNCIONAL (`setValores(fn)`), não o valor capturado de
   * `valores`. Com o valor capturado, dois cliques seguidos leem o MESMO estado
   * (React agrupa as atualizações) e a segunda linha sai com a mesma moeda da
   * primeira — foi o bug que apareceu com dois cliques rápidos: duas linhas EUR.
   */
  const adicionarMoeda = () => {
    setErro('')
    setValores((atuais) => {
      const usadas = new Set(atuais.map((v) => v.moeda))
      const livre = MOEDAS.find((m) => !usadas.has(m))
      if (!livre) {
        setErro('Todas as moedas disponíveis já foram usadas.')
        return atuais
      }
      return [...atuais, linhaVazia(livre)]
    })
  }

  const removerMoeda = (i: number) => {
    setErro('')
    setValores((atuais) => {
      if (atuais.length === 1) {
        setErro('O contrato precisa de ao menos uma moeda.')
        return atuais
      }
      const eraPrincipal = atuais[i]?.principal
      const restantes = atuais.filter((_, idx) => idx !== i)
      // se a removida era a principal, a primeira que sobra assume — o
      // contrato nunca fica sem moeda principal
      if (eraPrincipal && restantes.length > 0) {
        return restantes.map((l, idx) => ({ ...l, principal: idx === 0 }))
      }
      return restantes
    })
  }

  // totais por moeda — NUNCA somados entre si
  const totais = valores
    .filter((v) => Number(v.valor) > 0)
    .map((v) => ({ moeda: v.moeda, valor: Number(v.valor) }))

  const salvar = async () => {
    setErro('')
    setAviso('')

    if (!codigo.trim()) return setErro('Informe o código do contrato.')
    if (!cliente.trim() && !importador.trim()) return setErro('Informe o cliente ou o importador.')

    const m3Num = Number(String(m3).replace(',', '.'))
    if (!isFinite(m3Num) || m3Num <= 0)
      return setErro('O volume contratado (m³) precisa ser maior que zero.')

    const validos = valores.filter((v) => Number(String(v.valor).replace(',', '.')) > 0)
    if (validos.length === 0) return setErro('Informe ao menos um valor em moeda.')
    if (validos.filter((v) => v.principal).length !== 1)
      return setErro('Marque exatamente uma moeda como principal.')

    const moedas = validos.map((v) => v.moeda)
    if (new Set(moedas).size !== moedas.length)
      return setErro('A mesma moeda aparece mais de uma vez — junte os valores numa linha.')

    setSalvando(true)
    try {
      const entrada = validos.map<ValorContrato>((v) => ({
        moeda: v.moeda,
        valor: Number(String(v.valor).replace(',', '.')),
        preco_unitario: v.preco ? Number(String(v.preco).replace(',', '.')) : null,
        taxa_para_brl: v.taxa ? Number(String(v.taxa).replace(',', '.')) : null,
        principal: v.principal,
      }))

      const id = await criarContrato({
        codigo: codigo.trim(),
        cliente: cliente.trim() || importador.trim(),
        importador: importador.trim(),
        representante,
        local,
        especie,
        produto,
        mercado,
        m3_contrato: m3Num,
        qtde_containers: containers ? Number(containers) : null,
        certificacao,
        cites,
        data_inicio: dataInicio ? `${dataInicio} 00:00:00.000Z` : '',
        prazo_fim: prazoFim ? `${prazoFim} 00:00:00.000Z` : '',
        observacao,
        valores: entrada,
      })
      navigate(`/contratos/${id}`)
    } catch (e) {
      setErro('Não foi possível salvar: ' + (e as Error).message)
    } finally {
      setSalvando(false)
    }
  }

  const campo = (
    label: string,
    valor: string,
    set: (v: string) => void,
    placeholder = '',
    tipo = 'text',
  ) => (
    <div className="space-y-1">
      <label className="text-xs font-medium text-[#1A2E28]">{label}</label>
      <Input
        type={tipo}
        value={valor}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder}
        className="text-sm"
      />
    </div>
  )

  const select = (
    label: string,
    valor: string,
    set: (v: string) => void,
    opcoes: { v: string; t: string }[],
  ) => (
    <div className="space-y-1">
      <label className="text-xs font-medium text-[#1A2E28]">{label}</label>
      <select
        value={valor}
        onChange={(e) => set(e.target.value)}
        className="w-full h-9 rounded-md border border-input bg-transparent px-3 text-sm"
      >
        {opcoes.map((o) => (
          <option key={o.v} value={o.v}>
            {o.t}
          </option>
        ))}
      </select>
    </div>
  )

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A2E28] tracking-tight">
            Novo contrato
          </h1>
          <p className="text-sm text-[#617169] mt-1">
            Cadastro do contrato mãe. Depois de salvo, os volumes podem ser desdobrados em contratos
            filhos.
          </p>
        </div>
        <Button variant="outline" onClick={() => navigate('/contratos')}>
          Voltar
        </Button>
      </div>

      {erro && (
        <Card className="border-red-300 bg-red-50">
          <CardContent className="pt-4 text-sm text-red-700">{erro}</CardContent>
        </Card>
      )}
      {aviso && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="pt-4 text-sm">{aviso}</CardContent>
        </Card>
      )}

      {/* ---------- 1. Identificação ---------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Identificação</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-medium text-[#1A2E28]">Código do contrato *</label>
            <div className="flex gap-2">
              <Input
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                placeholder="IK26-3600"
                className="text-sm font-mono"
              />
              <Button type="button" variant="outline" size="sm" onClick={() => void sugerir()}>
                Sugerir
              </Button>
            </div>
            <p className="text-[11px] text-[#617169]">
              É o número que o financeiro digita no &quot;Nº do Pedido do Cliente&quot; do Omie.
            </p>
          </div>
          {campo('Cliente', cliente, setCliente, 'Nome do cliente')}
          {campo('Importador', importador, setImportador, 'GWW HOUTIMPORT')}
          {campo('Representante', representante, setRepresentante, 'RODRIGO')}
          {select('Local', local, setLocal, [
            { v: 'BELÉM', t: 'Belém' },
            { v: 'MOJÚ', t: 'Mojú' },
            { v: 'OUTRO', t: 'Outro' },
          ])}
          {select('Mercado', mercado, setMercado, [
            { v: 'internacional', t: 'Internacional' },
            { v: 'nacional', t: 'Nacional' },
          ])}
        </CardContent>
      </Card>

      {/* ---------- 2. Produto e volume ---------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">2. Produto e volume</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {campo('Espécie', especie, setEspecie, 'ANGELIM VERMELHA')}
          {select('Produto', produto, setProduto, [
            { v: 'Serrada', t: 'Serrada' },
            { v: 'Decking', t: 'Decking' },
            { v: 'Resíduos', t: 'Resíduos' },
            { v: 'Outro', t: 'Outro' },
          ])}
          {campo('Volume contratado (m³) *', m3, setM3, '320', 'text')}
          {campo('Qtde de containers', containers, setContainers, '16', 'number')}
          {select('Certificação', certificacao, setCertificacao, [
            { v: 'FSC', t: 'FSC' },
            { v: 'NAO_FSC', t: 'Não FSC' },
          ])}
          {select('CITES', cites, setCites, [
            { v: 'NAO_CITES', t: 'Não CITES' },
            { v: 'CITES', t: 'CITES' },
          ])}
          {campo('Data do contrato', dataInicio, setDataInicio, '', 'date')}
          {campo('Prazo de entrega', prazoFim, setPrazoFim, '', 'date')}
        </CardContent>
      </Card>

      {/* ---------- 3. Valores por moeda ---------- */}
      <Card className="border-[#34785A]">
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="text-base">3. Valores por moeda</CardTitle>
              <p className="text-xs text-[#617169] mt-1">
                Um contrato pode ter mais de uma moeda. Cada uma é controlada separadamente — o
                sistema nunca soma moedas diferentes.
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={adicionarMoeda}>
              <Plus className="h-4 w-4 mr-1" /> Adicionar moeda
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {valores.map((linha, i) => (
            <div
              key={i}
              className={`border rounded-lg p-3 space-y-2 ${
                linha.principal ? 'border-[#34785A] bg-[#F7F9F8]' : ''
              }`}
            >
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={linha.moeda}
                  onChange={(e) => setLinha(i, 'moeda', e.target.value as Moeda)}
                  className="h-8 rounded-md border border-input bg-white px-2 text-sm"
                >
                  {MOEDAS.map((m) => (
                    <option key={m} value={m}>
                      {m} — {NOME[m]}
                    </option>
                  ))}
                </select>

                <label className="flex items-center gap-1.5 text-xs text-[#617169] cursor-pointer">
                  <input
                    type="radio"
                    name="principal"
                    checked={linha.principal}
                    onChange={() => marcarPrincipal(i)}
                  />
                  principal
                </label>

                {linha.principal && (
                  <Badge className="bg-[#34785A] text-white">moeda do contrato</Badge>
                )}

                <span className="flex-1" />

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => removerMoeda(i)}
                  title="Remover esta moeda"
                >
                  <Trash2 className="h-4 w-4 text-red-600" />
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#617169]">
                    Valor total ({SIMBOLO[linha.moeda]})
                  </label>
                  <Input
                    value={linha.valor}
                    onChange={(e) => setLinha(i, 'valor', e.target.value)}
                    placeholder="48300,00"
                    className="text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[#617169]">
                    Preço por m³ ({SIMBOLO[linha.moeda]})
                  </label>
                  <Input
                    value={linha.preco}
                    onChange={(e) => setLinha(i, 'preco', e.target.value)}
                    placeholder="1725,00"
                    className="text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[#617169]">Taxa para R$</label>
                  <Input
                    value={linha.taxa}
                    onChange={(e) => setLinha(i, 'taxa', e.target.value)}
                    placeholder="5,162"
                    className="text-sm"
                  />
                </div>
              </div>

              {Number(linha.valor) > 0 && (
                <p className="text-xs text-[#1A2E28] font-medium">
                  {fmt(Number(String(linha.valor).replace(',', '.')), linha.moeda)}
                  {linha.taxa && Number(linha.taxa) > 0 && (
                    <span className="text-[#617169] font-normal">
                      {' '}
                      ≈ R${' '}
                      {(
                        Number(String(linha.valor).replace(',', '.')) * Number(linha.taxa)
                      ).toLocaleString('pt-BR', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  )}
                </p>
              )}
            </div>
          ))}

          {/* Totais por moeda — lado a lado, nunca somados */}
          {totais.length > 0 && (
            <div className="border-t pt-3">
              <p className="text-xs text-[#617169] mb-1">Total do contrato, por moeda:</p>
              <div className="flex flex-wrap gap-2">
                {totais.map((t) => (
                  <Badge key={t.moeda} variant="outline" className="text-sm py-1">
                    {fmt(t.valor, t.moeda)}
                  </Badge>
                ))}
              </div>
              {totais.length > 1 && (
                <p className="text-[11px] text-[#617169] mt-1">
                  Os valores ficam separados por moeda. Não há total único porque somar moedas
                  diferentes exigiria uma taxa de câmbio, e ela muda todo dia.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------- 4. Observações ---------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">4. Observações</CardTitle>
        </CardHeader>
        <CardContent>
          <textarea
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
            rows={3}
            placeholder="Medidas, condições, o que mais importar"
            className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
          />
        </CardContent>
      </Card>

      <div className="flex gap-2">
        <Button onClick={() => void salvar()} disabled={salvando}>
          {salvando ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
          {salvando ? 'Salvando…' : 'Cadastrar contrato'}
        </Button>
        <Button variant="outline" onClick={() => navigate('/contratos')}>
          Cancelar
        </Button>
      </div>
    </div>
  )
}

export default ContratoNovo
