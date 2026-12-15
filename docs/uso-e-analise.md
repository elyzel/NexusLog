# Uso e análise de logs

Para aprender a interpretar o relatório com um caso fictício, siga o [guia prático de investigação](guia-de-investigacao.md).

## Importar arquivos

Selecione **Importar Logs Padrão** para logs gerais. Arrastar o arquivo para a área de importação também usa esse modo. Para arquivos exportados pelo Intelligent Log Extractor, selecione **Importar Logs do ExtractorLog**.

O seletor aceita uma seleção múltipla no mesmo modo de importação. A seleção inteira tem limite de 64 MiB, inclusive para a soma dos dados descompactados, e até 512 arquivos. Cada arquivo avulso continua sujeito ao limite de 16 MiB.

### Configurar o fuso dos logs

1. Se houver eventos com data e hora completas e sem fuso, o NexusLog abre **Configurar horários da importação** antes do relatório. Escolha um fuso de origem para todo o conjunto ou selecione **Configurar fontes individualmente** para indicar o fuso de cada grupo de arquivo, canal e host. A pesquisa aceita cidade, país, identificador IANA ou offset no horário da amostra daquela fonte.
2. Escolha o **Formato de exibição**. UTC é o padrão. **Mesmo fuso horário da origem** identifica o fuso de cada evento nas listas e nos detalhes. Gráficos, intervalos e filtros agregados continuam em UTC nesse modo.
3. Em **Confirmar configuração temporal**, confira a conversão e as mudanças de data. Em caso de horário ambíguo, escolha a primeira ocorrência, a segunda ou mantenha o registro fora das análises temporais. Para horários inexistentes, confirme a exclusão temporal ou volte para verificar o fuso de origem. O registro bruto permanece disponível.
4. Use **Aplicar e iniciar análise** para liberar o relatório. Use **Cancelar importação** e confirme para descartar o processo atual e voltar ao caso anterior, se houver.

Horários com offset explícito e valores de época reconhecidos já fornecem um instante UTC e seguem diretamente para a análise quando toda a coleta está nessa situação. Dados inválidos e datas incompletas, incluindo syslog sem ano, continuam disponíveis como registros sem instante UTC. A seção **Configuração temporal** na Visão geral apresenta as contagens, os fusos aplicados e o histórico. Use **Reconfigurar interpretação temporal** para rever o assistente. Uma mudança de origem confirmada recalcula os horários originais e limpa o intervalo e a sequência ativos. Uma mudança só de exibição atua no relatório atual.

Ao reimportar os mesmos arquivos, na mesma ordem e no mesmo modo, o navegador pode preencher as escolhas anteriores. O armazenamento local guarda a configuração e o histórico vinculados ao identificador dos arquivos. Os arquivos e o relatório permanecem na sessão. [Detalhes da implementação temporal](assistente-temporal.md)

| Formato | Conteúdo aceito |
| --- | --- |
| CSV | Arquivo tabular com cabeçalho |
| JSON | Objeto, lista de registros ou objeto com uma lista em `events`, `records`, `logs` ou `items` |
| TXT | Linhas com data e hora no início, syslog RFC 5424 ou RFC 3164, campos `chave=valor`, JSON por linha ou tabela tabulada com cabeçalho |
| EVTX | Log binário do Windows no modo padrão |
| ExtractorLog | Exportação TXT por blocos ou arquivos de eventos `events.csv` e `events.json` |
| ZIP | Pacote de caso com manifesto, eventos e inventários no modo padrão |

O limite de análise é de 16 MiB por arquivo. Arquivos de texto devem usar UTF-8 ou UTF-16 com BOM. O seletor reconhece arquivos HTML, cuja análise está em desenvolvimento. Em EVTX, o relatório apresenta os registros decodificados em JSON e indica falhas de leitura parcial quando há eventos recuperados.

## Pacote de caso

Use **Importar Logs Padrão** para abrir o ZIP. O pacote deve conter uma pasta `00_manifest/` na raiz do caso. A importação aceita uma pasta externa única quando o ZIP inclui a pasta do caso junto com o seu conteúdo. O ZIP pode ter até 64 MiB e 512 entradas. Para interpretar os dados, o NexusLog lê até 64 MiB descompactados no total e 16 MiB por entrada.

### Pacotes forenses do LogsHarvest

O NexusLog usa `02_events/events.json` como fonte de eventos do sistema. Se faltar ou estiver ilegível, usa `events.csv` e, em seguida, `04_report/timeline.csv`. Visitas e downloads também usam uma representação por conjunto, com preferência pelo JSON. Os artefatos brutos ficam preservados no ZIP.

A **Cobertura do caso** mostra o estado e o período solicitado no `case.json`, os resultados por etapa e as informações disponíveis de `log-coverage.json`. O **Inventário** usa os registros de `01_volatile` e o horário de captura informado em cada arquivo.

Quando existe `00_manifest/SHA256SUMS.txt`, o NexusLog verifica todos os arquivos listados antes da análise. Um hash divergente ou um arquivo listado que esteja ausente impede a importação. Artefatos complementares de `03_raw/artifacts/` que estiverem fora da lista aparecem na cobertura como não verificados. Se o caso vier sem a lista, a cobertura informa que o SHA-256 está indisponível. A verificação aceita até 64 MiB por entrada e 512 MiB descompactados por ZIP.

### Convenções de leitura

Pacotes com outros esquemas podem usar as convenções abaixo.

| Conteúdo | Convenção aceita |
| --- | --- |
| Manifesto em `00_manifest/` | JSON com lista de registros ou objeto com `sources`, `files`, `entries`, `collections`, `artifacts`, `outputs` ou `collectionStatus`. Também aceita CSV com cabeçalho. Campos reconhecidos incluem `path`, `source`, `status`, `host`, `os`, `recordCount`, `firstEvent`, `lastEvent` e `message`. A data de coleta pode vir em `collectedAt` no objeto JSON. |
| `00_manifest/collection.log` | Aceita JSON por linha, campos `chave=valor` ou linhas no formato `status \| fonte ou caminho \| mensagem`. Os diagnósticos `output/WinLogExtractor.log` e `output/LogHarvest.log` usam as mesmas convenções. Linhas livres sem um status reconhecível são ignoradas. |
| Eventos | O pacote aceita EVTX, CSV, JSON, JSON por linha, TXT e arquivos `.log` textuais. O canal e o host vêm dos dados quando presentes. Para registros sem esses campos, o manifesto pode fornecer a origem e o host. |
| Inventário | Use um diretório `inventory/`, `inventario/` ou `snapshots/`, inclusive com prefixo numérico. Fora desses diretórios, declare `kind: "inventory"` ou um subtipo como `kind: "inventory:processes"` no manifesto. Para JSON, o leitor aceita objetos, listas ou envoltórios como `items`, `snapshots`, `inventory`, `records` ou `data`. |

Na **Cobertura do caso**, **Coletada sem registros** indica uma fonte que veio vazia ou foi registrada como vazia pelo coletor. **Sem coleta** indica fonte ausente ou arquivo reportado como coletado que não estava no pacote. Outros estados identificam coleta parcial, permissão negada e erro. Para os arquivos lidos, a tabela mostra os registros interpretados e o primeiro e o último horário UTC conhecido. Uma fonte pode ter registros e ainda assim ficar sem período quando seus horários são incompletos.

Históricos exportados com colunas como `visit_time` e `visit_date` podem identificar a época pelo nome do navegador, pelo caminho ou por `timestampEncoding`. Chrome e Edge usam microssegundos desde 1601. Firefox usa PRTime, em microssegundos desde 1970. A conversão mantém os microssegundos quando estão no arquivo. Horários sem fuso aplicado e entradas RFC 3164 sem ano ficam fora da linha do tempo UTC. [Época Chromium](https://chromium.googlesource.com/chromium/src/%2B/refs/heads/main/base/time/time.h), [PRTime do Firefox](https://source.firefox.dev/docs/nspr/reference/prtime.html)

## Investigar o relatório

A navegação fica à esquerda em desktop e tablet e na barra inferior em telas estreitas. Use Tab para chegar às abas, setas para cima e para baixo na lateral ou esquerda e direita na barra inferior, Home e End para alcançar as extremidades e Enter ou Espaço para abrir a seção. Voltar e Avançar no navegador alternam as seções visitadas durante o caso.

### Triagem na Visão geral

1. Confira os eventos, indícios por severidade, hosts e usuários distintos no recorte. **Cobertura da coleta** divide as fontes completas pelas fontes listadas para os hosts selecionados. Uma fonte coletada e vazia conta como completa. Coletas parciais aparecem separadamente. Arquivos avulsos têm intervalos observados por fonte e exibem a porcentagem como indisponível.
2. Consulte o **Mapa de calor por fonte**. As células com número mostram a contagem de eventos nos intervalos visíveis. Zero identifica um intervalo observado sem eventos no recorte. A faixa hachurada representa falta de dados de coleta, a borda tracejada indica período fora dos limites observados e o ponto marca uma fonte declarada vazia. Use o teclado para rolar a tabela horizontalmente.
3. Selecione uma **tática MITRE ATT&CK** para filtrar as abas. A contagem em cada tática usa os filtros de período, host, usuário e IP, o que permite alternar para outra tática sem limpar o recorte. Um achado permanece visível quando uma evidência compatível o sustenta nesse recorte. Itens de inventário sem tática catalogada ficam fora desse filtro.
4. Em **Entidades por resultado**, alterne entre **Falhas**, **Sucessos** e **Sem resultado informado**. Cada lista mostra até cinco valores. A contagem usa uma identidade principal por evento, priorizando a conta de destino em eventos de autenticação. Cada IP distinto pode contribuir uma vez por evento. O painel reúne aliases locais como SYSTEM, LOCAL SERVICE e NETWORK SERVICE e mantém SIDs sem resolução em sua própria lista. [Contas de serviço locais do Windows](https://learn.microsoft.com/en-us/windows/security/identity-protection/access-control/local-accounts)
5. Use **Primeiros achados** para ir à sequência de um indício. São exibidos até cinco itens em ordem de severidade, com os mais recentes primeiro em caso de empate.

### Explorar as demais abas

1. A barra global controla o período, os hosts, o usuário e o IP nas seis abas. Arraste no minimapa para selecionar o intervalo, use Shift ao arrastar para movê-lo ou ajuste **Início** e **Fim** pelo teclado. **Fuso exibido** muda a apresentação das horas. Para revisar a origem, abra **Visão geral → Reconfigurar interpretação temporal**. Registros RFC 3164 sem ano ficam disponíveis na lista de eventos quando o período inteiro está selecionado.
2. Na **Linha do tempo**, aproxime para abrir um evento individual. Use as setas do gráfico para mover o intervalo ou arraste o fundo de uma raia. As raias podem ser recolhidas e movidas pelos botões ao lado de seus nomes. **Ver dados da linha do tempo** abre a lista cronológica navegável por teclado.
3. Abra um evento para consultar o registro bruto, o JSON normalizado, a referência ao arquivo e as relações por logon, PID/PPID ou IP. Use as setas no painel para navegar e **Esc** para fechá-lo. Ajuste a janela de IP em minutos de acordo com o recorte. Use **Fixar na narrativa** para adicionar uma anotação e **Exportar narrativa Markdown** para baixar os registros anotados com horário UTC.
4. Em **Achados**, abra um indício e escolha **Ver sequência na linha do tempo**. A lista mostra em ordem cronológica as evidências do indício que pertencem ao recorte atual.
5. Use **Inventário**, **Entidades** e **Cobertura** para investigar os registros do recorte. As regras são avaliadas na importação. Os filtros recortam os indícios e os registros visíveis. Uma regra sem os insumos necessários aparece como **Não avaliada**.

As lacunas hachuradas indicam intervalos entre registros observados. Nos **Intervalos observados por fonte**, uma fonte sem eventos no recorte tem uma faixa vazia. Uma fonte sem coleta disponível aparece hachurada e com seu estado explícito. O intervalo mostrado por fonte usa o primeiro e o último evento conhecido, quando disponíveis.

### Inventário

Selecione um tipo de snapshot, busque pelo nome, host, arquivo ou campo textual e ordene por quantidade de indicadores, tipo, host ou data. Abra o nome do item para ver os campos importados. Use **Ver registro** quando o indício tiver evidência correlacionada. O período inclui itens coletados, criados ou alterados na janela e itens com evidência de criação ou autenticação nesse intervalo. Use um período explícito para investigar uma janela de incidente. Com o período inteiro, as comparações usam os limites do caso.

| Indicador | Evidência usada |
| --- | --- |
| Processo em execução sem criação correspondente | Snapshot Windows com host, PID e horário de criação dentro do intervalo observado de um arquivo de 4688 ou Sysmon 1 daquele host. A busca usa PID, imagem quando disponível e tolerância de cinco segundos. Uma lacuna pode refletir filtragem ou coleta parcial. |
| Serviço, tarefa ou usuário local criado | Timestamp explícito de criação ou evento de criação para o mesmo nome ou SID no host, até a hora da coleta. |
| Run/RunOnce a revisar | Chave reconhecida com referência a caminho de perfil de usuário ou diretório temporário. |
| Conexão TCP e autenticação | IP remoto de uma conexão TCP que aparece em evento de autenticação no mesmo host e no recorte, até a hora da coleta. |
| Assinatura WMI persistente | Classe ou tipo de assinatura reconhecido, ou campos de vínculo entre filtro e consumidor. |
| Crontab, timer ou unidade alterada | Data explícita de alteração dentro da janela. |

As marcações são indícios para investigação. O cruzamento usa campos de primeiro nível reconhecidos e datas com zona explícita nos snapshots. Os nomes de tipo podem vir do manifesto ou do arquivo. Snapshots desconhecidos permanecem pesquisáveis em **Outros snapshots**. O filtro de tática MITRE se aplica a eventos e achados e deixa o inventário vazio enquanto estiver ativo. [Evento Windows 4688](https://learn.microsoft.com/windows/security/threat-protection/auditing/event-4688), [Eventos do Sysmon](https://learn.microsoft.com/en-us/windows/security/operating-system-security/sysmon/sysmon-events)

### Entidades

Escolha **Usuários**, **IPs**, **Hosts** ou **Processos** e abra uma entrada. O histórico mostra o primeiro e o último avistamento, a contagem de registros, as fontes identificadas e outras entidades que aparecem nos mesmos registros. Selecione uma relação para abrir o histórico daquela entidade. Em **Ver na linha do tempo**, o pivô usa a identidade selecionada como filtro adicional e libera a sequência de um achado anterior. Remova o filtro pelo botão **Entidade** da barra global.

O pivô usa nomes qualificados por domínio quando disponíveis e permite consultar SIDs observados. A identidade de processo combina host, imagem e PID disponíveis. Se um PID e a mesma imagem forem reutilizados no mesmo host, os registros podem aparecer no mesmo histórico. Use o período e consulte as evidências para distinguir sessões.

### Cobertura e qualidade

A matriz lista fontes coletadas, parciais, vazias, negadas, ausentes e com erro. Cada linha mostra host, arquivo, contagens, mensagens do coletor e primeiro e último evento conhecidos. A **retenção estimada** é a duração entre esses extremos, sujeita a lacunas. Ao selecionar o período, a matriz destaca fontes cujo intervalo observado cobre apenas parte da janela ou fica inteiramente fora dela.

Abra os sinais de auditoria para consultar os hosts com registros de 4688 que incluem linha de comando, PowerShell 4104, Sysmon e auditd. A ausência de registros deixa a auditoria sem confirmação. O painel de qualidade mostra relógio divergente quando relatado, offsets UTC explícitos em hosts diferentes, journal volátil, bloqueio de histórico do navegador, Prefetch desabilitado e canais inexistentes informados como vazios. Um offset diferente pode ser esperado entre fusos. Um alerta de coleta inclui a fonte do diagnóstico quando disponível. [Linha de comando em eventos 4688](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/component-updates/command-line-process-auditing), [Armazenamento do journal](https://freedesktop.org/software/systemd/man/latest/systemd-journald.html)

Os diagnósticos dependem das mensagens estruturadas e dos campos efetivamente exportados.

## Regras atuais

| Regra | Critério |
| --- | --- |
| Força bruta | Pelo menos cinco falhas em cinco minutos no mesmo grupo de usuário, IP e host, conforme os campos disponíveis. Uma autenticação bem-sucedida nesse grupo, em até dez minutos da última falha, eleva a severidade de média para alta. |
| Limpeza de logs | Evento Windows 1102 no canal Security, evento 104 no canal System ou registro genérico que indique limpeza concluída. O achado é de severidade alta e pode ocorrer em manutenção autorizada. |
| Lacuna de tempo | Intervalo de seis horas ou mais entre eventos consecutivos em ordem cronológica. O achado é de severidade baixa e pode refletir a coleta ou o recorte do arquivo. |

Os limites de tempo e contagem estão em [rules/config.ts](../src/features/log-analysis/rules/config.ts).

### Detecção por plataforma

| Plataforma | Indícios que podem aparecer |
| --- | --- |
| Windows | Autenticação ou sessão RDP, bloqueio de conta, criação de conta, adição a grupo privilegiado, instalação de serviço, criação de tarefa agendada, termos configurados em bloco PowerShell, Defender desativado ou nova exclusão, assinatura WMI, reinício ou desligamento inesperado e bugcheck. |
| Ubuntu | Falhas SSH repetidas e eventual sucesso relacionado, falha ou uso raro de sudo ou su, criação ou alteração de conta, mudança de crontab ou timer, operação de pacote perto de login, falta de memória e alteração de módulo do kernel. |

O Windows usa canal, provedor e campos do evento para qualificar os IDs. Reconexões 4778 precisam indicar RDP no tipo, nome ou mensagem da sessão. O 4732 exige um grupo privilegiado configurado. O 5007 exige evidência de uma exclusão nova. No Ubuntu, executar uma tarefa cron rotineira, por si só, fica fora da regra de alteração de agendamento. [Eventos Windows para monitoramento](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/plan/appendix-l--events-to-monitor), [Encaminhamento de eventos Windows](https://learn.microsoft.com/en-us/windows/security/threat-protection/use-windows-event-forwarding-to-assist-in-intrusion-detection), [Eventos do Defender](https://learn.microsoft.com/en-us/defender-endpoint/troubleshoot-microsoft-defender-antivirus)

Por padrão, o SSH agrupa pelo menos três falhas da mesma conta e IP no mesmo host em cinco minutos. Um sucesso em até dez minutos da última falha eleva a severidade. Para sudo ou su, falhas são avaliadas diretamente e sucessos raros exigem uma base de pelo menos oito operações bem-sucedidas no host durante o caso. A janela padrão para correlacionar uma instalação ou atualização de pacote a login é de 15 minutos. O leitor importa transações do `apt/history.log` e linhas auditd reconhecidas. Acrescente o contexto de host no manifesto quando o próprio arquivo não o informar.

### Correlação entre fontes

- **Navegação e execução.** A regra procura download ou visita a um domínio raro até dez minutos antes de uma execução de interesse no mesmo host. A raridade exige pelo menos cinco visitas registradas no histórico do host e até uma visita ao nome de domínio observado. Os sinais de execução vêm dos termos ou caminhos configurados. A regra usa cada registro de navegação uma vez para evitar repetir o mesmo indício.
- **Cadeia de incidente.** No mesmo host, pelo menos duas falhas com a mesma conta e IP são seguidas por login bem-sucedido, execução, persistência e limpeza de log. Por padrão, as falhas ficam em cinco minutos, o sucesso ocorre em até dez minutos da última falha, as etapas seguintes têm até 15 minutos entre si e a cadeia inteira tem até 45 minutos. A sequência exige pelo menos duas fontes e horário UTC em ordem. A execução precisa coincidir com o `logonId` quando disponível nos dois registros ou com a conta. Nas etapas de persistência e limpeza, a regra usa o vínculo de sessão ou conta se houver identificação e aceita host e janela temporal quando esses campos faltam.

Abra um indício para ler a justificativa, os falsos positivos comuns e o mapeamento MITRE ATT&CK quando aplicável. Use **Ver sequência na linha do tempo** para rever as evidências cronologicamente. Os mapeamentos são referências para investigação. Sinais operacionais como OOM, desligamentos e proximidade de uma instalação a um login ficam sem técnica direta. [Serviços Windows no ATT&CK](https://attack.mitre.org/techniques/T1543/003/), [Agendamento no ATT&CK](https://attack.mitre.org/techniques/T1053/), [Execução de usuário no ATT&CK](https://attack.mitre.org/techniques/T1204/)

Na aba **Cobertura**, expanda **Insumos e contexto**. A regra aparece como **Não avaliada** quando faltam campos, sinais de auditoria, fontes ou um host comum para a correlação. A auditoria desativada é explicitada quando consta nos metadados estruturados da coleta. A falta de um evento específico, por si só, indica apenas que o insumo não foi observado quando aquela regra exige confirmação de auditoria.

## Arquivos de exemplo

- [windows-suspeito.csv](../fixtures/analysis/windows-suspeito.csv) permite explorar a linha do tempo, as regras e os filtros.
- [servidor-suspeito.json](../fixtures/analysis/servidor-suspeito.json) usa horários locais fictícios. Para incluir esses horários na análise, selecione **Brasília, Brasil** (`America/Sao_Paulo`).
- [extractor-system.txt](../fixtures/analysis/extractor-system.txt) exemplifica uma exportação TXT por blocos. Use o modo **ExtractorLog**.
- [fase1-windows.csv](../fixtures/analysis/fase1-windows.csv) inclui autenticação e sessão RDP, criação de tarefa, instalação de serviço e limpeza de log.
- [fase1-ubuntu.txt](../fixtures/analysis/fase1-ubuntu.txt) inclui SSH, sudo, cron e um registro sem ano.
- [fase1-caso-ficticio.zip](../fixtures/analysis/fase1-caso-ficticio.zip) reúne os exemplos acima, histórico Firefox, um processo de inventário e fontes vazias, ausentes, negadas e corrompidas. Importe o ZIP pelo modo padrão, confira os indícios e procure esses estados na **Cobertura do caso**.
- [fase2-sequencia.csv](../fixtures/analysis/fase2-sequencia.csv) inclui seis eventos de um indício de autenticação, dois processos relacionados, um reinício e uma lacuna. Importe o CSV, abra **Achados**, selecione **Falhas de autenticação seguidas de sucesso** e escolha **Ver sequência na linha do tempo**. Abra um registro da sequência, anote e exporte a narrativa. Use o caso ZIP para comparar os estados de coleta e consultar o inventário.
- [fase3-caso-triagem.zip](../fixtures/analysis/fase3-caso-triagem.zip) inclui coletas completas, uma parcial, uma fonte vazia e fontes ausentes ou negadas. Confira a cobertura de quatro entre sete fontes, alterne Falhas e Sucessos para comparar contas e SIDs e selecione **Evasão de defesa** para recortar a limpeza fictícia de log. [fase3-triagem.json](../fixtures/analysis/fase3-triagem.json) contém o cenário de eventos usado no pacote e pode ser importado sozinho.
- [fase4-caso-correlacao.zip](../fixtures/analysis/fase4-caso-correlacao.zip) reúne os cenários [Windows](../fixtures/analysis/fase4-windows.json) e [Ubuntu](../fixtures/analysis/fase4-ubuntu.txt), com um download fictício e metadados de coleta. Em **Achados**, selecione a regra **Cadeia de autenticação, execução, persistência e limpeza**. Abra o indício e confira as etapas em Security e System. Depois, filtre por **Navegação próxima a execução de interesse** para comparar as duas evidências da correlação.
- [fase5-caso-inventario.zip](../fixtures/analysis/fase5-caso-inventario.zip) reúne [RDP, persistência e limpeza no Windows](../fixtures/analysis/fase5-windows.json), [SSH, sudo, cron e auditd no Ubuntu](../fixtures/analysis/fase5-ubuntu.txt), snapshots e metadados de coleta. Em **Inventário**, busque `sem-par-demo` e compare com `verificado-demo`. Selecione **Conexões TCP** e abra o registro vinculado a `192.0.2.55`. Em **Entidades**, abra esse IP e confira os eventos em Security e RemoteConnectionManager antes de aplicar o pivô na linha do tempo. Em **Cobertura**, recorte de 12:02 a 12:15 UTC em 26 de novembro de 2026 e confira os avisos de intervalo, os estados **Sem coleta** e **Coletada sem registros** e os diagnósticos fictícios do LogHarvest.
- [fixtures/import/](../fixtures/import/) contém exemplos de CSV válido, arquivo vazio e extensão fora da lista.
