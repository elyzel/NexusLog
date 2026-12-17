# Guia prático de investigação no Traceback

Use este guia para entender o que o Traceback analisou, verificar a origem de um achado e registrar uma conclusão que outra pessoa consiga conferir. Para acompanhar com dados fictícios, importe o [pacote de treino](../fixtures/analysis/fase5-caso-inventario.zip).

## 1. Confira o que entrou na análise

1. Na tela inicial, selecione **Importar Logs Padrão** para abrir um EVTX, CSV, JSON, TXT ou ZIP de caso. Para uma exportação no formato ExtractorLog, use **Importar Logs do ExtractorLog**.
2. Em **Visão geral → Resumo**, confira **Período analisado** e **Registros não interpretados no caso**. O primeiro mostra os limites dos horários reconhecidos no recorte. O segundo conta registros do caso que o leitor não conseguiu interpretar. Um EVTX com falhas de decodificação também pode gerar um relatório parcial.
3. Abra **Cobertura** e confirme se o host, a fonte e o intervalo de interesse aparecem. Para investigar um incidente às 12h, procure as fontes daquele host que cobrem esse horário. A primeira e a última ocorrência delimitam a faixa observada. Pode haver lacunas entre elas.
4. Se o arquivo tiver horários completos sem zona, indique o fuso de origem no assistente antes de abrir o relatório. **Fuso exibido** muda como as horas aparecem na tela. Para corrigir o fuso de origem depois, abra **Visão geral → Reconfigurar interpretação temporal**. Registros com horário UTC indisponível ficam fora do gráfico e podem ser consultados em **Ver dados da linha do tempo** com o período inteiro.

Um evento é um registro interpretado do arquivo. Um achado é um indício produzido por uma regra a partir de um ou mais eventos. Um item de inventário é um retrato do estado coletado, como um serviço presente ou uma conexão aberta. Compare a hora da **Coleta** com as datas de **Criação** e **Alteração** antes de posicionar esse item na sequência.

## 2. Saiba o que procurar em cada aba

| Aba | Pergunta que ajuda a responder | Como usar |
| --- | --- | --- |
| **Visão geral** | Em qual host, fonte ou intervalo devo começar? | Use os totais, o **Mapa de calor por fonte** e **Primeiros achados**. Um pico representa concentração de registros. Abra os eventos daquele intervalo para entender o motivo. |
| **Linha do tempo** | O que aconteceu antes e depois? | Selecione um período global e abra **Ver dados da linha do tempo**. Clique em um evento para ler a origem, o registro bruto e os eventos relacionados. |
| **Entidades** | Onde mais esse usuário, IP, host ou processo aparece? | Selecione o tipo, busque o valor e abra o histórico. Compare fontes, primeiro e último avistamento e entidades nos mesmos registros. Use **Ver na linha do tempo** para aplicar o pivô, isto é, o filtro exato da entidade. |
| **Achados** | Qual padrão a regra identificou? | Abra o indício e leia a justificativa, as evidências e os falsos positivos comuns. Use **Ver sequência na linha do tempo** para percorrer os registros em ordem. A severidade ajuda a definir prioridades de revisão. |
| **Inventário** | O que estava presente e quais itens se relacionam ao recorte? | Filtre pelo tipo de snapshot, abra o item e compare suas datas. Quando houver **Ver registro**, confira a evidência do cruzamento. |
| **Cobertura** | O que os dados permitem verificar? | Compare os status das fontes, o intervalo observado, os sinais de auditoria e os motivos em **Cobertura das regras**. |

Os filtros globais se acumulam. Comece com host e período e acrescente usuário ou IP conforme a pergunta. Se a lista ficar vazia, confira o período e os botões de filtro de entidade e tática **MITRE**. O inventário fica vazio enquanto uma tática está selecionada. Use **Limpar filtros globais** para retomar a visão do caso inteiro.

## 3. Leia um registro e confira o vínculo

Na **Linha do tempo**, abra o evento que sustenta o achado. **Registro bruto** mostra o conteúdo lido da fonte. **Ver JSON normalizado** mostra como o Traceback interpretou e organizou os campos. Se os dois parecerem divergir, registre a diferença e consulte a origem antes de concluir.

| Campo | Como interpretar |
| --- | --- |
| **Horário, host e fonte** | Use os três em conjunto. Registre o horário em UTC e identifique o computador e o canal ou arquivo de onde veio a evidência. |
| **Registro e ID do evento** | **Registro** identifica uma entrada no relatório. **ID do evento** é o código informado pela fonte. Em um ZIP, anote também o caminho e a posição do registro no arquivo quando aparecerem no painel. |
| **Ator, alvo e resultado** | Confira qual identidade executou a ação, qual foi afetada e se o evento registra sucesso, falha ou resultado desconhecido. Uma tentativa e uma autenticação bem-sucedida precisam ser tratadas como ocorrências distintas. |
| **Logon ID** | Compare o identificador de sessão no mesmo host para ligar uma autenticação a outras ações. Use o horário e a conta para verificar o contexto. |
| **PID, PPID e imagem** | PID identifica o processo. PPID identifica o processo pai. Confira host, horário e executável, pois o mesmo PID pode reaparecer depois. |
| **IP de origem e destino** | Confira o papel do IP em cada evento. Um endereço em comum indica uma relação a investigar e pode corresponder a várias sessões. |

Leia **Eventos relacionados** como candidatos a revisão. Mesma sessão no mesmo host, proximidade temporal e coincidência de IP são vínculos com significados diferentes. Escreva qual deles realmente apareceu na evidência.

### Interprete uma ausência

| O que aparece | O que você pode registrar |
| --- | --- |
| **Coletada sem registros** | A fonte veio vazia ou foi declarada vazia pelo coletor. Confira a mensagem e o período da coleta. |
| **Parcial**, **Acesso negado**, **Sem coleta** ou **Erro de leitura ou coleta** | Há uma limitação daquela fonte. Registre qual host, fonte e intervalo foram afetados. |
| **Janela fora do intervalo observado** | Os horários disponíveis nessa fonte ficam fora do período selecionado. Se o aviso for parcial, identifique qual parte da janela ficou de fora. |
| **Avaliada**, sem achado visível | A regra pôde ser executada. Confira se o critério foi atendido nos dados importados e se algum filtro está ocultando um achado. |
| **Não avaliada** | Leia o motivo em **Cobertura das regras**. A regra pode precisar de outra fonte, campo ou sinal de auditoria. |

Se a análise ficar inconclusiva, indique a evidência que faria diferença. Por exemplo, para verificar a criação de um processo, indique o host, a hora aproximada e qual fonte de execução faltou.

## 4. Pratique com um caso fictício

1. Importe o [ZIP de treino](../fixtures/analysis/fase5-caso-inventario.zip). Selecione o host **posto-nogueira** e mantenha a exibição em UTC.
2. Em **Entidades → IPs**, busque `192.0.2.55`. Abra o histórico e compare os registros de **Security** e **RemoteConnectionManager**. Escolha **Ver na linha do tempo** e abra **Ver dados da linha do tempo** para rever os eventos.
3. Depois de remover o filtro de entidade, vá a **Inventário → Conexões TCP**. Em **TCP de teste**, abra **Ver registro**. A conexão aparece no snapshot das **12:11 UTC**. O registro relacionado em **Security** é uma autenticação das **12:04 UTC** de **26/11/2026**. Confira o IP e o host nos dois registros.
4. Em **Inventário → Processos**, compare `sem-par-demo.exe` com `verificado-demo.exe`. O primeiro tem um indicador de criação sem par na telemetria importada. O segundo tem uma criação encontrada no Sysmon. Consulte **Cobertura** antes de explicar a diferença.
5. Para praticar a leitura de um achado, importe [fase2-sequencia.csv](../fixtures/analysis/fase2-sequencia.csv). Abra **Achados → Falhas de autenticação seguidas de sucesso** e use **Ver sequência na linha do tempo**. Confirme as cinco falhas e o sucesso posterior da conta `operador-teste` em `estacao-cedro`. A sequência sustenta uma revisão da autenticação. A autorização desse acesso depende de contexto adicional.

Uma conclusão possível para o cruzamento de rede é “O IP `192.0.2.55` aparece na autenticação das 12:04 UTC e no snapshot TCP das 12:11 UTC do host `posto-nogueira`. Os dados disponíveis deixam em aberto se a conexão pertencia à mesma sessão.”

## 5. Registre o que você conseguiu verificar

Abra os eventos relevantes e use **Fixar na narrativa** para anotar de que forma cada evidência sustenta sua leitura. Em **Linha do tempo**, use **Exportar narrativa Markdown** para baixar os registros fixados e suas anotações antes de importar outro arquivo. Complete o texto exportado com o recorte, as limitações e os pontos em aberto.

```markdown
## Resumo da investigação

- **Escopo** — arquivo, hosts, período e fuso.
- **Fato observado** — ação, resultado, conta ou IP e horário.
- **Evidência** — fonte, ID do evento, caminho e posição do registro quando disponíveis.
- **Interpretação** — qual vínculo foi observado e que outras explicações cabem.
- **Limites da coleta** — fontes ausentes, parciais, horários incertos ou regras não avaliadas.
- **Ponto em aberto** — dado necessário para confirmar ou descartar a hipótese.
```

Para consultar formatos, campos aceitos e critérios específicos dos detectores, use a [referência de uso e análise de logs](uso-e-analise.md).
