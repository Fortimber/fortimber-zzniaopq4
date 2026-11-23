import React, { useState, useRef, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Bell, CheckCircle2, ChevronRight } from 'lucide-react'
import pb from '@/lib/pocketbase/client'

// F2 — sino com notificações REAIS.
//
// ANTES: mostrava um único item fixo — "Volume de entrega abaixo do planejado em
// Expedição #102" — que não existe. O sino tinha bolinha de "1 nova" para sempre,
// inclusive num sistema sem nenhum alerta. Um alerta falso é pior que nenhum:
// ensina a pessoa a ignorar o sino.
//
// AGORA: conta execuções com erro e divergências abertas. Zero alerta = sino
// limpo, sem bolinha.

interface Alerta {
  id: string
  titulo: string
  detalhe: string
  quando: string
  href: string
}

const dataBR = (iso: string) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '')

export const NotificationsPopover: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false)
  const [alertas, setAlertas] = useState<Alerta[]>([])
  const [carregado, setCarregado] = useState(false)
  const popoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    if (isOpen) document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])

  useEffect(() => {
    let vivo = true
    const carregar = async () => {
      const lista: Alerta[] = []
      try {
        // execuções recentes que não terminaram bem
        const execs = await pb.collection('execucoes_omie').getList(1, 20, {
          sort: '-created',
          requestKey: null,
        })
        for (const e of execs.items as unknown as Record<string, unknown>[]) {
          const resultado = String(e.resultado ?? '')
          if (resultado === 'ok') continue
          lista.push({
            id: 'ex-' + String(e.id),
            titulo: 'Coleta do Omie com falha',
            detalhe: String(e.mensagem_erro || e.metodo || 'sem detalhe'),
            quando: String(e.created ?? ''),
            href: '/omie',
          })
        }
      } catch {
        /* sem permissão ou collection vazia: sem alerta */
      }

      // EXECUÇÕES DE FONTE (F2-T45)
      //
      // BUG REAL (23/11/2026): o sino lia SÓ `execucoes_omie`. Toda execução
      // registrada pelo caminho novo — `execucoes_fonte`, que é o que a tela
      // Fontes usa e o que o aceite §8 pede ("falha de fonte gera sinal
      // visível") — era invisível aqui. Uma carga CSV que falhasse não avisava
      // ninguém.
      //
      // Agora as duas origens entram, com títulos diferentes para a pessoa
      // saber o que quebrou.
      try {
        const execsFonte = await pb.collection('execucoes_fonte').getList(1, 20, {
          sort: '-created',
          requestKey: null,
        })
        for (const e of execsFonte.items as unknown as Record<string, unknown>[]) {
          const resultado = String(e.resultado ?? '')
          if (resultado === 'ok') continue
          lista.push({
            id: 'ef-' + String(e.id),
            titulo:
              resultado === 'parcial'
                ? 'Sincronização parcial — ' + String(e.fonte ?? '')
                : 'Falha na fonte — ' + String(e.fonte ?? ''),
            detalhe: String(e.erro || 'execução sem detalhe de erro'),
            quando: String(e.iniciado_em || e.created || ''),
            href: '/fontes',
          })
        }
      } catch {
        /* collection vazia ou sem permissão */
      }

      try {
        const divs = await pb.collection('divergencias').getList(1, 20, {
          filter: 'estado = "aberta"',
          sort: '-created',
          requestKey: null,
        })
        for (const d of divs.items as unknown as Record<string, unknown>[]) {
          lista.push({
            id: 'dv-' + String(d.id),
            titulo: String(d.origem ?? 'Divergência'),
            detalhe: String(d.descricao ?? ''),
            quando: String(d.created ?? ''),
            href: '/omie',
          })
        }
      } catch {
        /* idem */
      }

      if (!vivo) return
      // ORDENAR ANTES DE CORTAR.
      //
      // BUG REAL: o corte era `lista.slice(0, 10)` na ordem em que os blocos
      // foram montados — primeiro Omie, depois fontes, depois divergências.
      // Com 10 falhas do Omie, a falha da carga CSV nunca aparecia, mesmo sendo
      // a mais recente. Um alerta que existe mas não é mostrado é pior que não
      // ter alerta: dá a impressão de que a fonte está bem.
      //
      // Ordenar por data descendente e cortar depois garante que o que quebrou
      // por último é o que aparece primeiro.
      lista.sort((a, b) => String(b.quando).localeCompare(String(a.quando)))
      setAlertas(lista.slice(0, 10))
      setCarregado(true)
    }
    void carregar()
    return () => {
      vivo = false
    }
  }, [])

  const total = alertas.length

  return (
    <div className="relative" ref={popoverRef}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="relative p-2 rounded-lg text-[#617169] hover:text-[#1A2E28] hover:bg-[#F6F7F4] transition-colors focus:outline-none focus:ring-2 focus:ring-[#34785A]/30"
        aria-label="Abrir notificações"
        aria-expanded={isOpen}
      >
        <Bell className="w-5 h-5" />
        {/* bolinha SÓ quando há alerta real */}
        {total > 0 && (
          <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#D97706] ring-2 ring-white" />
        )}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Notificações"
          className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-xl border border-[#E5E9E4] shadow-lg py-2 z-50"
        >
          <div className="px-4 py-2 border-b border-[#E5E9E4] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[#1A2E28]">Notificações</span>
              {total > 0 && (
                <span className="text-[10px] bg-[#D97706]/10 text-[#D97706] font-semibold px-1.5 py-0.5 rounded-full">
                  {total} {total === 1 ? 'nova' : 'novas'}
                </span>
              )}
            </div>
          </div>

          <div className="p-3 max-h-80 overflow-y-auto">
            {!carregado && <p className="text-xs text-[#617169]">Carregando…</p>}

            {carregado && total === 0 && (
              <div className="p-4 text-center">
                <CheckCircle2 className="w-6 h-6 text-[#34785A] mx-auto mb-2" />
                <p className="text-sm text-[#1A2E28] font-medium">Sem alertas</p>
                <p className="text-xs text-[#617169] mt-1">
                  Nenhuma falha de coleta e nenhuma divergência aberta.
                </p>
              </div>
            )}

            {alertas.map((a) => (
              <Link
                key={a.id}
                to={a.href}
                onClick={() => setIsOpen(false)}
                className="block p-3 rounded-lg hover:bg-[#F6F7F4] transition-colors mb-1"
              >
                <div className="flex items-start gap-2.5">
                  <span className="w-2 h-2 rounded-full bg-[#D97706] shrink-0 mt-1.5" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#1A2E28] truncate">
                        {a.titulo}
                      </span>
                      <span className="text-[10px] text-[#617169] shrink-0">
                        {dataBR(a.quando)}
                      </span>
                    </div>
                    <p className="text-xs text-[#617169] mt-1 leading-relaxed line-clamp-2">
                      {a.detalhe}
                    </p>
                  </div>
                </div>
              </Link>
            ))}
          </div>

          {total > 0 && (
            <div className="px-4 py-2 border-t border-[#E5E9E4]">
              <Link
                to="/omie"
                onClick={() => setIsOpen(false)}
                className="text-xs font-medium text-[#34785A] hover:text-[#2B6349] transition-colors inline-flex items-center gap-1"
              >
                <span>Ver no painel Omie</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
export default NotificationsPopover
