/* Main App Component - Handles routing (using react-router-dom), query client and other providers - use this file to add all routes */
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import { Toaster as Sonner } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import Index from './pages/Index'
import Cargas from './pages/Cargas'
import Contratos from './pages/Contratos'
import ContratoDetalhePage from './pages/ContratoDetalhe'
import ContratoNovo from './pages/ContratoNovo'
import Uat from './pages/Uat'
import Omie from './pages/Omie'
import Faturamento from './pages/Faturamento'
import Fontes from './pages/Fontes'
import Divergencias from './pages/Divergencias'
import Login from './pages/Login'
import Layout from './components/Layout'
import RotaProtegida from './components/RotaProtegida'

// F2-T10 (SPEC-F2-03): login único em /login e guarda de rota.
//
// Antes cada página tinha o próprio formulário de login, com e-mail
// pré-preenchido no código. Aqui existe UMA porta de entrada e toda rota
// interna passa por RotaProtegida.

const App = () => (
  <BrowserRouter>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          element={
            <RotaProtegida>
              <Layout />
            </RotaProtegida>
          }
        >
          <Route path="/" element={<Index />} />
          <Route path="/cargas" element={<Cargas />} />
          <Route path="/contratos" element={<Contratos />} />
          <Route path="/contratos/novo" element={<ContratoNovo />} />
          <Route path="/contratos/:id" element={<ContratoDetalhePage />} />
          <Route path="/uat" element={<Uat />} />
          <Route path="/omie" element={<Omie />} />
          <Route path="/faturamento" element={<Faturamento />} />
          <Route path="/fontes" element={<Fontes />} />
          <Route path="/divergencias" element={<Divergencias />} />
          {/* Rotas desconhecidas caem no Index envolto pelo AppLayout */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </TooltipProvider>
  </BrowserRouter>
)

export default App
