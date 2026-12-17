# Configuração temporal dos logs

O Traceback separa o valor original, o instante UTC e a apresentação. O registro bruto e o campo `tsOriginal` preservam a evidência. `timestamp` e `tsUtc` representam o mesmo instante usado pelos índices, filtros, gráficos e regras. `timeStatus`, `timeZoneOriginal`, `timeZoneApplied` e `timeOffset` registram o resultado da interpretação. O fuso de exibição é uma configuração do caso.

## Arquivos e responsabilidades

| Área | Arquivos |
| --- | --- |
| Assistente e componentes novos | [TimezoneConfigurationWizard](../src/features/log-analysis/components/TimezoneConfigurationWizard.tsx), [TimeZoneSelector](../src/features/log-analysis/components/TimeZoneSelector.tsx) e [CaseTimeSummary](../src/features/log-analysis/components/CaseTimeSummary.tsx) |
| Modelo, validação e conversão | [temporal](../src/features/log-analysis/model/temporal.ts), [temporal-import](../src/features/log-analysis/analysis/temporal-import.ts), [timestamp](../src/features/log-analysis/parsers/timestamp.ts) e [normalize](../src/features/log-analysis/parsers/normalize.ts) |
| Importação e controle do caso | [ImportCard](../src/features/log-analysis/components/ImportCard.tsx), [import.worker](../src/features/log-analysis/workers/import.worker.ts), [check-file](../src/features/log-analysis/workers/check-file.ts) e [read-case](../src/features/log-analysis/workers/read-case.ts) |
| Configuração persistida | [temporal-storage](../src/features/log-analysis/components/temporal-storage.ts) |
| Apresentação | [InvestigationWorkspace](../src/features/log-analysis/components/InvestigationWorkspace.tsx), [AnalysisResults](../src/features/log-analysis/components/AnalysisResults.tsx), [formatadores de relatório](../src/features/log-analysis/components/report-format.ts), linha do tempo, achados e histórico de entidades |
| Testes | [Protocolo do worker](../src/features/log-analysis/workers/temporal-import.test.ts), [fluxos do assistente](../src/features/log-analysis/components/ImportCard.test.tsx) e testes existentes de parser, regras, investigação e navegação |

O worker lê os eventos uma vez e mantém o lote preliminar em memória. O perfil lista contagens e fontes, e as solicitações de prévia retornam amostras do caso. Somente a confirmação válida habilita a execução das regras e as consultas ao relatório. Na reconfiguração, o worker substitui o índice depois que o novo relatório foi gerado. A troca somente de exibição reaproveita a análise existente.

Os arquivos novos incluem os três componentes acima, o índice local `time-zone-regions.json`, o armazenamento `temporal-storage.ts`, o modelo `temporal.ts`, a análise `temporal-import.ts` e seus testes de protocolo. Os módulos existentes de importação, timestamp, normalização, consulta ao worker, resumo, timeline, entidades, achados e cobertura foram adaptados. Os estilos do diálogo usam o [CSS global](../src/app/styles.css). A instalação reaproveita o Temporal e as APIs do navegador, sem pacote adicional.

## Regras e rastreabilidade

- Timestamps com offset ISO explícito e épocas de navegador ou Unix reconhecidas preservam o instante original. A configuração de origem vale para timestamps locais sem fuso.
- O Temporal já usado no projeto aplica as regras históricas do IANA disponíveis no ambiente do navegador. O deslocamento pesquisável usa o horário da amostra da fonte. Os nomes de países e territórios do seletor vêm do índice distribuído com a aplicação. [Índice de zonas do IANA tzdb](https://raw.githubusercontent.com/eggert/tz/main/zone.tab)
- Em uma sobreposição, ambas as ocorrências são possíveis. O usuário decide qual usar ou exclui aquele horário das análises temporais. Um horário inexistente só pode ficar fora dessas análises ou ser revisto com outro fuso. As ocorrências excluídas mantêm o registro bruto sem UTC.
- Um identificador SHA-256 vincula o histórico local aos conteúdos, nomes, ordem e modo de importação. O histórico contém configurações e datas de alteração. O aplicativo mantém os arquivos e resultados na sessão. Se o armazenamento local ou a API criptográfica estiver indisponível, a configuração vale na sessão.
- O modo de fuso por evento exibe cada instante na zona de origem conhecida e mantém os agregados em UTC. A comparação cronológica entre fontes sempre usa os instantes normalizados.

## Limites

As escolhas de transição são aplicadas por categoria ao conjunto importado. O agrupamento de origem usa arquivo, canal e host disponíveis nos eventos. Se o exportador omitir essas informações, os registros podem compartilhar um grupo. Datas de inventário e de manifesto continuam usando o tratamento próprio desses artefatos. A restauração local exige reimportar os mesmos arquivos. Os limites de importação continuam valendo por arquivo e pelo total da seleção.

## Verificação

- `pnpm test` cobre o bloqueio antes da confirmação, escolhas obrigatórias, preservação ao voltar, cancelamento, prévias, persistência, DST, reconfiguração e mudança somente de exibição. As suítes anteriores continuam verificando importação, parsers, regras, navegação e investigação.
- `pnpm build` valida os tipos e gera a distribuição estática.
- O preview no Chromium foi exercitado em 1280, 900 e 390 px com formatos CSV e ExtractorLog, seleção múltipla, conversão que muda de dia, transições ambíguas ou inexistentes e restauração das escolhas. As requisições ficaram restritas aos recursos locais do site.
