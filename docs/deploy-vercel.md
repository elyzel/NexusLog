# Publicação na Vercel

O Traceback é publicado na raiz do domínio como um site estático. O build inclui o Web Worker e o WebAssembly do leitor EVTX. A versão atual pode ser publicada sem variáveis de ambiente ou serviços de backend.

## Importar o projeto

1. Importe o repositório Git em **Add New → Project** na Vercel.
2. Use a raiz do repositório em **Root Directory** e mantenha a instalação automática pelo `pnpm-lock.yaml`.
3. Confira os valores abaixo e inicie o deploy. O preset e as opções de build estão em [vercel.json](../vercel.json). A versão de Node está em [package.json](../package.json).

| Configuração | Valor |
| --- | --- |
| Root Directory | Raiz do repositório |
| Framework Preset | Vite |
| Build Command | `pnpm run build` |
| Output Directory | `dist` |
| Node.js | `24.x` |

Referências oficiais sobre [Vite na Vercel](https://vercel.com/docs/frameworks/frontend/vite), [configuração do build](https://vercel.com/docs/builds/configure-a-build) e [detecção do pnpm](https://vercel.com/docs/package-managers).

## Conferir o deploy

1. Abra a URL gerada e importe [windows-suspeito.csv](../fixtures/analysis/windows-suspeito.csv) pelo modo padrão.
2. Verifique as abas **Linha do tempo** e **Achados**. Altere o período na barra global, confira o recorte nas duas abas e abra um indício para examinar sua sequência e evidências.
3. Importe um EVTX de teste. Nas ferramentas do navegador, confirme o carregamento do worker e do arquivo `.wasm` a partir do domínio do site.

Em caso de falha no build, confira a versão do Node, a detecção do pnpm e a pasta raiz nos logs do deploy. Se a página carregar com erro de importação, confira no navegador se os arquivos do worker e do leitor EVTX foram entregues pelo build.
