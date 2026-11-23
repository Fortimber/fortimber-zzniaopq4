import React from 'react'
import { Search, ChevronRight, Menu } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { NotificationsPopover } from './NotificationsPopover'

// F2 — o cabeçalho mostra o USUÁRIO AUTENTICADO, não um perfil fixo.
//
// ANTES: exibia "Ricardo Mendes / Diretor de Operações" — um nome que não
// existe na Fortimber — para todo mundo, inclusive para quem estava logado como
// uat@fortimber.local. É o tipo de detalhe que faz a pessoa desconfiar de todo
// o resto da tela.
//
// AGORA: nome e papel vêm de `pb.authStore.record`. Sem sessão, mostra
// "não autenticado" em vez de inventar alguém.

const lerUsuario = () => {
  const rec = pb.authStore.record as unknown as {
    name?: string
    email?: string
    role?: string
  } | null
  if (!pb.authStore.isValid || !rec) {
    return { nome: 'Não autenticado', papel: '', iniciais: '?' }
  }
  const nome = String(rec.name || rec.email || 'Usuário')
  const papelCru = String(rec.role || '')
  const papel =
    papelCru === 'admin'
      ? 'Administrador'
      : papelCru === 'operador'
        ? 'Operador'
        : papelCru === 'leitor'
          ? 'Leitor'
          : papelCru || 'sem papel'
  const iniciais = nome
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
  return { nome, papel, iniciais: iniciais || '?' }
}

interface HeaderProps {
  onOpenMobileMenu: () => void
  currentPageTitle?: string
}

export const Header: React.FC<HeaderProps> = ({
  onOpenMobileMenu,
  currentPageTitle = 'Visão Geral',
}) => {
  const usuario = lerUsuario()
  return (
    <header className="sticky top-0 z-20 h-16 bg-white border-b border-[#E5E9E4] flex items-center justify-between px-4 sm:px-6 lg:px-8 shrink-0">
      {/* Left: Mobile menu toggle + Breadcrumbs */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-2 rounded-lg text-[#1A2E28] hover:bg-[#F6F7F4] transition-colors focus:outline-none focus:ring-2 focus:ring-[#34785A]/30"
          aria-label="Abrir menu lateral"
        >
          <Menu className="w-5 h-5 text-[#1A2E28]" />
        </button>

        {/* Breadcrumb */}
        <nav aria-label="Navegação estrutural" className="flex items-center gap-1.5 text-sm">
          <span className="text-[#617169] font-normal hover:text-[#1A2E28] transition-colors">
            Fortimber
          </span>
          <ChevronRight className="w-4 h-4 text-[#617169]/60 shrink-0" />
          <span className="text-[#1A2E28] font-semibold tracking-tight">{currentPageTitle}</span>
        </nav>
      </div>

      {/* Center/Right Actions */}
      <div className="flex items-center gap-3 sm:gap-4">
        {/* Global Search (Input on md+, Icon only on small screens) */}
        <div className="relative hidden md:block">
          <div className="flex items-center w-72 h-9 pl-3 pr-2 rounded-lg bg-[#F6F7F4] border border-[#E5E9E4] text-sm text-[#1A2E28] transition-all focus-within:bg-white focus-within:border-[#34785A]/50 focus-within:ring-2 focus-within:ring-[#34785A]/15">
            <Search className="w-4 h-4 text-[#617169] mr-2 shrink-0" />
            <input
              type="text"
              readOnly
              placeholder="Pesquisar (Ctrl+K)"
              className="bg-transparent text-sm w-full outline-none text-[#1A2E28] placeholder-[#617169] cursor-pointer"
            />
            <kbd className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium text-[#617169] bg-white rounded border border-[#E5E9E4] select-none shadow-2xs">
              ⌘K
            </kbd>
          </div>
        </div>

        {/* Mobile Search Icon Button */}
        <button
          type="button"
          className="md:hidden p-2 rounded-lg text-[#617169] hover:text-[#1A2E28] hover:bg-[#F6F7F4] transition-colors focus:outline-none focus:ring-2 focus:ring-[#34785A]/30"
          aria-label="Pesquisar"
          title="Pesquisar"
        >
          <Search className="w-5 h-5" />
        </button>

        {/* Notification Dropdown */}
        <NotificationsPopover />

        {/* Usuário autenticado — nome e papel reais, sem perfil fictício */}
        <div className="flex items-center gap-2 pl-2 border-l border-[#E5E9E4]">
          <div className="hidden sm:flex flex-col items-end leading-tight">
            <span className="text-xs font-medium text-[#1A2E28] truncate max-w-[160px]">
              {usuario.nome}
            </span>
            {usuario.papel && <span className="text-[11px] text-[#617169]">{usuario.papel}</span>}
          </div>
          <div
            className="w-8 h-8 rounded-full bg-[#34785A] text-white flex items-center justify-center text-xs font-semibold tracking-wide shadow-2xs select-none"
            title={`${usuario.nome}${usuario.papel ? ` (${usuario.papel})` : ''}`}
            aria-label={`Perfil de ${usuario.nome}`}
          >
            {usuario.iniciais}
          </div>
        </div>
      </div>
    </header>
  )
}
export default Header
