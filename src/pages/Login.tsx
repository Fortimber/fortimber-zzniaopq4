import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import pb from '@/lib/pocketbase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

// F2-T10 — tela de login única (SPEC-F2-03)
//
// POR QUE UMA TELA SÓ
//
// Antes, cada página tinha seu próprio formulário de login — Cargas, UAT, Omie,
// Faturamento — e todos vinham com o e-mail PREENCHIDO no código:
// `uat@fortimber.local`. Isso é conveniência de demonstração que virou porta de
// entrada: quem abre a tela não precisa saber a conta, ela já está lá.
//
// Aqui:
//
//   • campo vazio, sem valor inicial;
//   • uma única porta de entrada;
//   • depois de entrar, a rota de origem é respeitada;
//   • a mensagem de erro NÃO diz se o e-mail existe (evita enumeração de contas).
//
// A conta `uat@` continua existindo para teste automatizado — mas o hook de UAT
// recusa resposta vinda dela (F2-T09), porque aceite assinado por conta de
// fixture não é aceite humano.

export const Login: React.FC = () => {
  const navigate = useNavigate()
  // sem valor inicial: nada de e-mail pré-preenchido
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [verSenha, setVerSenha] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const entrar = async () => {
    setErro('')
    const identidade = email.trim()
    const segredo = senha
    if (!identidade || !segredo) {
      setErro('Preencha e-mail e senha.')
      return
    }
    setOcupado(true)
    try {
      await pb.collection('users').authWithPassword(identidade, segredo)
      // respeita de onde a pessoa veio
      const params = new URLSearchParams(window.location.search)
      const destino = params.get('de') || '/'
      navigate(destino.startsWith('/') ? destino : '/', { replace: true })
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status === 400) {
        // mensagem que NÃO revela se a conta existe
        setErro('E-mail ou senha não conferem.')
      } else if (status === 429) {
        setErro('Muitas tentativas seguidas. Aguarde cerca de 30 segundos.')
      } else {
        setErro('Não foi possível conectar ao servidor. Tente novamente.')
      }
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="min-h-[70vh] flex items-center justify-center">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Entrar</CardTitle>
          <p className="text-sm text-[#617169] mt-1">
            Use a sua conta individual. A conta de teste não serve para a UAT.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="seu e-mail"
            autoComplete="username"
            autoFocus
          />
          <div className="space-y-1">
            <Input
              type={verSenha ? 'text' : 'password'}
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              placeholder="sua senha"
              autoComplete="current-password"
              onKeyUp={(e) => setCapsLock(!!(e.getModifierState && e.getModifierState('CapsLock')))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void entrar()
              }}
            />
            <label className="flex items-center gap-2 text-xs text-[#617169] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={verSenha}
                onChange={(e) => setVerSenha(e.target.checked)}
                className="h-3 w-3"
              />
              Mostrar senha
            </label>
          </div>
          {capsLock && (
            <p className="text-xs text-amber-700">
              Caps Lock está ativado — a senha diferencia maiúsculas.
            </p>
          )}
          <Button onClick={() => void entrar()} disabled={ocupado || !email || !senha}>
            {ocupado ? 'Entrando…' : 'Entrar'}
          </Button>
          {erro && <p className="text-sm text-red-600">{erro}</p>}
        </CardContent>
      </Card>
    </div>
  )
}

export default Login
