# NexusLog

Aplicação web para análise local de arquivos de log. O Web Worker interpreta CSV com cabeçalho, JSON com objeto ou lista de registros, TXT e EVTX. O relatório apresenta os indícios, os registros que os motivaram e a cobertura das regras. HTML segue em desenvolvimento.

O importador aceita arquivos de até 16 MiB em memória. Para arquivos de texto, aceita UTF-8 e UTF-16 com BOM. Nos TXT, reconhece linhas com data e hora no início, syslog RFC 5424 e RFC 3164, campos `chave=valor`, JSON por linha e tabelas tabuladas com cabeçalho. O relatório permite informar um fuso IANA para horários sem zona. Horários válidos entram na análise em UTC. O syslog RFC 3164 omite o ano e permanece sem data UTC.

O EVTX nativo do Windows é decodificado no navegador por um módulo WebAssembly. A evidência EVTX é exibida em JSON decodificado do registro binário. Falhas encontradas durante a leitura são informadas no relatório de uma importação parcial. [Crate Rust `evtx`](https://crates.io/crates/evtx/0.15.1)

Use **Importar Logs Padrão** para a importação geral ou **Importar Logs do ExtractorLog** para exportações do Intelligent Log Extractor. A segunda opção lê TXT por blocos e os arquivos `events.csv` e `events.json` do extrator. A importação de arquivos arrastados para a área inicial usa o modo padrão.

Nos dois modos, o dashboard agrupa eventos e indícios por intervalos UTC adaptados ao período do log. O gráfico conta os indícios pelo horário de início. Os rankings mostram os cinco valores mais frequentes de usuário, IP e host. A tabela de achados permite combinar busca por texto ou evidência, filtro de severidade, filtro de regra e ordenação por severidade ou horário.

Os limites atuais estão em `src/rules/config.ts`. A regra de força bruta procura cinco falhas em cinco minutos e aumenta a severidade se houver sucesso correlacionado em até dez minutos da última falha. A regra de lacunas sinaliza intervalos de seis horas ou mais entre eventos cronologicamente consecutivos. A limpeza de logs identifica eventos Windows 1102 no canal Security e 104 no canal System, além de registros genéricos com indicação explícita de limpeza.

## Desenvolvimento

No Windows, após instalar as dependências, clique duas vezes em `Abrir NexusLog.cmd`. O atalho abre o aplicativo no navegador e usa o Node.js disponível no computador, inclusive o do Codex quando encontrado. Se o atalho iniciar o Vite, mantenha a janela do terminal aberta enquanto usa a aplicação.

Requisitos de execução local: Node.js 22.12 ou mais recente e pnpm.

```sh
pnpm install
pnpm dev
```

Abra o endereço local exibido pelo Vite, normalmente `http://localhost:5173/`. O `index.html` do projeto é a entrada do Vite e, quando aberto diretamente, exibe as instruções de inicialização.

```sh
pnpm test
pnpm build
pnpm preview
```

Os arquivos em `fixtures/import/` são fictícios e permitem experimentar a importação de um CSV, a rejeição de um arquivo vazio e a rejeição de uma extensão fora da lista.

Os arquivos em `fixtures/analysis/` incluem logs normais e suspeitos em CSV, JSON e TXT e um exemplo corrompido. No JSON `servidor-suspeito.json`, selecione `America/Sao_Paulo` para avaliar as regras temporais usando os horários locais fictícios.

### Recompilar o leitor EVTX

O módulo gerado em `src/parsers/evtx-wasm/` já faz parte do projeto. Para recompilá-lo, use o Rust com o alvo `wasm32-unknown-unknown` e `wasm-bindgen-cli` 0.2.114.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.114 --locked
cargo build --manifest-path wasm/evtx/Cargo.toml --target wasm32-unknown-unknown --release --locked
wasm-bindgen --target web --out-dir src/parsers/evtx-wasm wasm/evtx/target/wasm32-unknown-unknown/release/evtx_wasm.wasm
```
