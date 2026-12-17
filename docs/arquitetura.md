# Arquitetura

O Traceback usa React e TypeScript com Vite. O site é distribuído como arquivos estáticos. A leitura dos logs, a análise e a apresentação do relatório acontecem no navegador.

## Estrutura do repositório

```text
NexusLog/
├── docs/                        # Guias do projeto
├── fixtures/
│   ├── analysis/                # Exemplos fictícios de análise
│   └── import/                  # Exemplos fictícios de importação
├── src/
│   ├── app/                     # Entrada React, layout e estilos globais
│   └── features/
│       └── log-analysis/
│           ├── components/      # Importação, relatório, gráfico e tabela
│           ├── workers/         # Web Worker e validação do arquivo
│           ├── parsers/         # Leitura de formatos e normalização dos registros
│           │   └── evtx-wasm/    # Artefatos gerados do leitor EVTX
│           ├── analysis/        # Execução das regras e agregação do painel
│           ├── rules/           # Regras de detecção e configuração
│           └── model/           # Contratos de importação, eventos e relatório
├── wasm/evtx/                   # Código Rust, lockfile e licença do leitor
├── index.html                   # Entrada HTML do Vite
├── vite.config.ts               # Build, desenvolvimento e política do documento
└── vercel.json                  # Configuração de publicação
```

Os arquivos de teste ficam junto aos módulos que exercitam. Os arquivos de exemplo ficam em `fixtures/` e servem tanto aos testes automatizados quanto à verificação manual.

## Shell e navegação

[AppShell](../src/app/AppShell.tsx) organiza o cabeçalho e a área principal. Depois da importação, [NavRail](../src/app/NavRail.tsx) acrescenta a navegação do relatório à esquerda. Em telas abaixo de 768 px, a navegação ocupa uma barra inferior fixa. O shell reserva espaço para a barra de acordo com a largura da tela.

[BrandIntro](../src/app/BrandIntro.tsx) exibe a abertura uma vez por sessão de aba. A abertura solicita ao navegador que baixe o worker e o WebAssembly em segundo plano. A política do documento permite conexões apenas à própria origem, e a análise começa quando o usuário importa um arquivo. A fonte da abertura está em [src/assets/fonts](../src/assets/fonts/), com licença OFL.

O array `reportSections` define os rótulos, ícones, hashes e vínculos entre as abas e seus painéis. O estado da aba vem do hash e acompanha a navegação de histórico pelo navegador. Os filtros globais e o período permanecem em `InvestigationWorkspace` durante a alternância entre os painéis.

## Fluxo de dados

1. A interface recebe o arquivo e envia ao Web Worker um `ImportRequest` com o arquivo, o modo de importação e o fuso escolhido, quando houver.
2. O worker valida a extensão e o tamanho. Para um ZIP, lê o diretório central a partir de fatias do arquivo e expande uma entrada por vez. O limite por entrada, o orçamento total descompactado, o tamanho do ZIP e a quantidade de entradas ficam em [rules/config.ts](../src/features/log-analysis/rules/config.ts).
3. Os parsers interpretam os registros e a normalização produz `LogEvent` com horário original, UTC quando disponível, precisão, origem e posição lógica do registro. O [catálogo](../src/features/log-analysis/parsers/event-catalog.ts) combina ID com canal ou provedor para eventos Windows e aplica padrões de texto a fontes Linux. A classificação e as referências MITRE descrevem o evento. As regras de detecção usam os campos observados para produzir indícios.
4. Para um pacote, o worker lê o manifesto e os diagnósticos estruturados. Ele agrega os eventos das entradas válidas, separa o inventário em `SnapshotItem` e gera `CollectionStatus` por fonte, arquivo e host quando disponíveis. Um arquivo com erro recebe sua própria linha de cobertura.
5. O worker agrupa os timestamps locais por arquivo, canal e host. Se algum evento precisa de fuso, a interface recebe o perfil da coleta e abre o assistente. O worker aguarda a confirmação, aplica a conversão a partir dos timestamps originais e atualiza os limites das fontes antes de executar as regras. [Configuração temporal](assistente-temporal.md)
6. O worker devolve o relatório e mantém o índice cronológico, os registros brutos e o inventário em memória. As abas compartilham período, hosts, usuário, IP, tática MITRE e pivô por entidade. O worker aplica o recorte e retorna densidade por categoria, marcadores, indicadores, rankings por resultado e cobertura. A lista virtualizada solicita fatias da ordenação atual. O painel solicita o registro bruto e os registros relacionados quando o usuário abre um evento.
7. A interface guarda as anotações e os registros fixados durante o caso. A exportação Markdown é criada localmente como um arquivo para download. Substituir o caso encerra o worker anterior após a nova análise. A configuração temporal e suas revisões podem ser recuperadas no navegador ao reimportar o mesmo conjunto de arquivos.

A linha do tempo desenha as raias em SVG. O worker limita os pontos individuais e consolida os eventos em intervalos quando a janela é longa ou densa. Eventos de limpeza, reinício ou erro de sistema e a sequência selecionada recebem marcadores próprios dentro desses limites. A busca de relações usa logon e PID/PPID no mesmo host. A relação por IP usa uma janela de proximidade temporal configurável e pode cruzar hosts.

A Visão geral recebe até cinco valores por ranking e cinco indícios prioritários. Para o mapa de calor, o worker agrega até 16 intervalos, mantém as contagens por fonte no recorte atual e envia as linhas em páginas. Os limites de cada fonte e o estado do coletor determinam a diferença entre ausência de observação e contagem zero. A resolução de identidades é feita localmente, com uma tabela de SIDs conhecidos. [SIDs conhecidos no protocolo Windows](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-dtyp/81d92bba-d22b-4a8c-908a-554ab29148ab)

Depois da normalização, o worker complementa as três regras originais com detectores Windows, Ubuntu e correlações entre fontes. [config.ts](../src/features/log-analysis/rules/config.ts) concentra ativações, padrões e janelas. O avaliador registra os insumos de cada regra e consulta o manifesto quando ele existe. Os correlacionadores usam eventos ordenados por host, buscam candidatos dentro das janelas configuradas e devolvem os identificadores das evidências. A cadeia de incidente também identifica a etapa de cada registro. O relatório usa esses registros na tabela de achados e na linha do tempo.

As consultas de investigação da Fase 5 usam o identificador do recorte. [inventory.ts](../src/features/log-analysis/analysis/inventory.ts) cruza snapshots com índices por host, horário, PID, IP ou identificador de recurso. [entities.ts](../src/features/log-analysis/analysis/entities.ts) indexa os registros por entidade e calcula as relações ao abrir o histórico. Os índices dessas abas são montados sob demanda no worker e substituídos quando o recorte muda. As respostas paginadas carregam os detalhes visíveis e os IDs das evidências. [case-evidence.ts](../src/features/log-analysis/model/case-evidence.ts)

O [modelo de coleta](../src/features/log-analysis/model/collection.ts) compara a janela com os limites de cada fonte. [coverage-quality.ts](../src/features/log-analysis/analysis/coverage-quality.ts) combina eventos, diagnósticos e campos do inventário para mostrar sinais de auditoria e alertas no worker. A identificação de canal inexistente ocorre na leitura do pacote e vale para a matriz, os totais e o mapa de calor. Os diagnósticos de auditoria usam hosts e período. Os alertas de coleta também examinam metadados e configurações desses hosts, que descrevem a coleta como um todo.

O aplicativo mantém os arquivos e resultados em memória durante a sessão. O site serve o JavaScript, os estilos e o módulo WebAssembly. A importação dos logs usa o arquivo selecionado localmente, sem envio à Vercel.

O ZIP usa a API nativa de descompressão no worker. O leitor aceita entradas sem compressão ou Deflate, confere os limites declarados e o tamanho real e verifica o CRC de cada entrada lida. A descompressão não escreve em disco. ZIP64, volumes separados e criptografia estão fora dos formatos suportados. [API DecompressionStream no MDN](https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream/DecompressionStream)

O catálogo usa a documentação de [eventos Windows](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/plan/appendix-l--events-to-monitor), [Sysmon](https://learn.microsoft.com/en-us/sysinternals/downloads/sysmon) e [Microsoft Defender](https://learn.microsoft.com/en-us/defender-endpoint/troubleshoot-microsoft-defender-antivirus). O mapeamento ATT&CK complementa a classificação quando o tipo de evento tem relação direta com uma técnica, como [instalação de serviço Windows](https://attack.mitre.org/techniques/T1543/003/) ou [assinatura de evento WMI](https://attack.mitre.org/techniques/T1546/003/).

## Evolução do produto

A primeira etapa prioriza a investigação visual. O objetivo é dar contexto a picos da linha do tempo, facilitar a leitura de uma sequência de eventos e mostrar a evidência associada a cada indício.

Em uma etapa posterior, um agente de IA poderá explicar os achados com referências às evidências do relatório. Qualquer integração com um serviço externo deverá definir quais dados podem sair do navegador, como serão minimizados e quando o usuário autoriza o envio.
