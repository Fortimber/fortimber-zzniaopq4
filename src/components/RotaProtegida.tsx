import React from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import pb from '@/lib/pocketbase/client'

// F2-T10 — guarda de rota (SPEC-F2-03)
//
// Toda rota protegida passa por aqui. Sem sessão válida, redireciona para
// /login guardando a origem em `?de=`, para a pessoa voltar onde estava.
//
// POR QUE UM COMPONENTE E NÃO UMA CHECAGEM EM CADA TELA: cada tela tinha o seu
// próprio `if (!logado) return <formulario>`. Doze lugares para esquecer um. Aqui
// é um só, e uma tela nova já nasce protegida por estar dentro do Layout.

interface Props {
  children: React.ReactNode
}

export const RotaProtegida: React.FC<Props> = ({ children }) => {
  const local = useLocation()

  if (!pb.authStore.isValid) {
    const de = encodeURIComponent(local.pathname + local.search)
    return <Navigate to={`/login?de=${de}`} replace />
  }

  return <>{children}</>
}

export default RotaProtegida
