# Traceback

O Traceback é uma aplicação web para investigar arquivos de log no navegador. O relatório reúne uma linha do tempo, os usuários, IPs e hosts mais frequentes, e os indícios detectados com seus registros de evidência.

## Início rápido

Use Node.js 24 e pnpm 10.26 ou superior. A partir da raiz do repositório, execute:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Abra o endereço exibido pelo Vite. No Windows, após a instalação, também é possível iniciar o Traceback com [Abrir NexusLog.cmd](Abrir%20NexusLog.cmd).

Para experimentar o relatório, selecione **Importar Logs Padrão** e abra [windows-suspeito.csv](fixtures/analysis/windows-suspeito.csv).

## Documentação

| Guia | Conteúdo |
| --- | --- |
| [Guia prático de investigação](docs/guia-de-investigacao.md) | Passo a passo para ler o relatório, conferir evidências e escrever uma conclusão |
| [Uso e análise de logs](docs/uso-e-analise.md) | Formatos, interpretação do relatório e exemplos |
| [Arquitetura](docs/arquitetura.md) | Pastas, fluxo dos dados e evolução do produto |
| [Desenvolvimento](docs/desenvolvimento.md) | Instalação, testes e recompilação do leitor EVTX |
| [Publicação na Vercel](docs/deploy-vercel.md) | Configuração do projeto e validação do deploy |
