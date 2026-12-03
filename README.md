# 🐧 Linux-monitor

Um painel moderno, leve e em tempo real para monitorar recursos de hardware e serviços do sistema em **qualquer distribuição Linux** (Ubuntu, Debian, Fedora, Arch, CentOS, Alpine, etc.).

![Tela principal do Linux-monitor](docs/desktop.png)

---

## 🚀 Funcionalidades

- **📊 Visão Geral do Hardware (Painel 1)**:
  - **Processador (CPU)**: Modelo, arquitetura, contagem de núcleos/threads, frequência atual (GHz), temperatura (°C) e medidor de carga geral + individual por núcleo.
  - **Memória RAM & Swap**: Uso total, livre, disponível, percentual em tempo real e uso de Swap.
  - **Discos & Armazenamento**: Listagem completa de partições montadas (`/`, `/boot`, etc.), sistema de arquivos, espaço total, usado, disponível e barra de porcentagem de uso.
- **⚙️ Serviços & Processos (Painel 2)**:
  - **Serviços do Sistema (Systemd)**: Listagem de todos os serviços systemd com status (Ativo, Parado, Falha), descrição e botões de ação rápida (**Reiniciar**, **Parar**).
  - **Processos em Execução**: Tabela interativa dos processos ordenados por consumo de CPU/Memória, com busca por nome/PID e botão para finalizar processos (`Kill`).
- **⚡ Tempo Real (Live Stream)**:
  - Atualização automática via Server-Sent Events (SSE) sem sobrecarregar o servidor.
- **🎨 Personalização (tema e fundo)**:
  - **Cor de destaque**: seis paletas (ciano, azul, verde, violeta, âmbar e rosa) aplicadas a todos os módulos — títulos, abas ativas, botões, barras e foco.
  - **Fundo do desktop**: "Aurora" animada em CSS é o padrão, com a variante "Fluxo" e os papéis de parede Montanhas, Abstrato e Cidade em `public/backgrounds/`.
  - **Upload de imagem**: JPG/PNG/WebP até 8 MB, redimensionada no navegador e salva junto com o tema no `localStorage`.
  - A cor acompanha o usuário em todos os módulos; o fundo aparece apenas na tela principal. Botão **🎨 Personalizar** na barra superior (trocar cor, escolher fundo, enviar imagem ou restaurar o padrão).
- **🐧 Ícone da distribuição**:
  - A barra superior mostra a logo da distro detectada em `/etc/os-release` (Ubuntu, Debian, Fedora, openSUSE, Arch, Alpine, CentOS, Red Hat, Rocky, Alma, Mint, Manjaro, Kali, Raspberry Pi, Gentoo, NixOS, Void, Slackware, Zorin, elementary, Pop!_OS, deepin, EndeavourOS e Solus) e usa a mesma imagem como favicon; distros desconhecidas caem no Tux.

---

## 📋 Pré-requisitos

- **Node.js** v18+ instalado
- **PM2** (opcional, recomendado para gerenciar o processo em segundo plano)

---

## 🛠️ Instalação Rápida (Script Automático)

Clone o repositório e execute o script de instalação (configurado por padrão para a porta `3032`):

```bash
git clone https://github.com/brodrigos/Linux-monitor.git
cd Linux-monitor
chmod +x install.sh
sudo ./install.sh
```

> **Root é obrigatório para o painel completo.** O `install.sh` recusa rodar sem `sudo` e cria o serviço systemd com `User=root`. Sem root, o painel até monitora, mas **limpeza de disco, remoção de apps, cache do kernel, ações em serviços e backup/montagem SMB falham** (a API responde 403 explicando e o painel mostra um aviso). Para rodar manualmente, use `sudo`. A limpeza de disco detecta o gerenciador da distro (APT, DNF, Zypper, Pacman ou APK) e limpa o cache correspondente.

---

## 🔧 Instalação Manual

1. **Instalar dependências**:
   ```bash
   npm ci --omit=dev
   ```

2. **Iniciar o servidor** (como root, para backup em `/var/backups` e montagem SMB):
   ```bash
   sudo PORT=3032 node server.js
   ```

3. **Gerenciar como serviço** (recomendado): use `sudo ./install.sh`, que cria o serviço systemd como root. Alternativa com PM2:
   ```bash
   sudo pm2 start ecosystem.config.js
   sudo pm2 save
   sudo pm2 startup
   ```

4. **Rodar os testes**:
   ```bash
   npm test
   ```

---

## 🌐 Acesso e autenticação

Abra no navegador:
`http://<IP-DO-SERVIDOR>:3032` (ex: `http://192.168.1.101:3032`)

Por padrão o painel **abre sem token**, sem tela de login: a API responde sem `Authorization` e o log avisa. **Atenção:** sem token, **qualquer um que alcance a porta** pode usar *todas* as ações do painel, inclusive as destrutivas — encerrar processos, limpar disco, remover aplicativos e criar/remover backups e compartilhamentos SMB. Em servidor exposto, restrinja a `HOST=127.0.0.1` (acesse por túnel SSH) ou bloqueie a porta no firewall, por exemplo:

```bash
sudo ufw allow from 192.168.1.0/24 to any port 3032 proto tcp
```

### Habilitar o token depois

Inicie com `PANEL_AUTH=on`. Na primeira execução nesse modo o token é gerado em `.panel-token` (permissão `600`) no diretório do projeto; leia com `sudo cat .panel-token` e informe na tela de login (o token fica no `localStorage` do navegador). Para usar um token fixo (containers, automação), defina `PANEL_TOKEN` — **definir só `PANEL_TOKEN` já liga a autenticação**.

```bash
sudo PANEL_AUTH=on PORT=3032 node server.js
```

Com o token ligado, todas as rotas `/api` exigem `Authorization: Bearer <token>` ou `?token=<token>` (usado por links de download e pelo EventSource). `PANEL_AUTH=off` volta a desligar, mesmo que `PANEL_TOKEN` esteja definido.

### Variáveis de ambiente

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `3032` | Porta HTTP |
| `HOST` | `0.0.0.0` | Interface de escuta |
| `PANEL_TOKEN` | — | Token fixo; defini-lo sozinho já exige autenticação |
| `PANEL_AUTH` | `off` | `on` exige token (gerado em `.panel-token`); `off` mantém o painel aberto, inclusive para as ações destrutivas |
| `DATA_DIR` | raiz do projeto | Onde ficam estado, agendamentos, shares e token |
| `BACKUP_DIR` | `/var/backups/linux-monitor` | Destino local dos backups (criado com `700`) |
| `BACKUP_PATHS` | `/etc,/home` | Caminhos incluídos no backup |
| `BACKUP_RETENTION` | `10` | Quantos backups manter por destino (`0` desativa) |
| `BACKUP_MIN_FREE_MB` | `512` | Espaço livre mínimo exigido antes de iniciar |
| `SMB_ROOT` | `/mnt/smb` | Raiz dos pontos de montagem SMB |

---

## 📂 Endpoints da API

### Sistema
- `GET /api/status` — Dados consolidados de CPU, memória, discos e sistema.
- `GET /api/status/stream` — Stream SSE com atualizações de hardware.
- `GET /api/services` / `POST /api/service/action` — Lista e controla serviços systemd.
- `GET /api/processes` / `POST /api/process/action` — Lista e finaliza processos.
- `GET /api/memory` / `POST /api/memory/clear-cache` — Uso de RAM e limpeza do cache do kernel (root).
- `GET /api/apps` / `POST /api/apps/remove` — Lista e remove pacotes da distro (snap, dpkg/apt, rpm/dnf/zypper, pacman ou apk); a remoção recebe `{ name, manager }` e recusa pacotes essenciais (systemd, glibc, sudo, snapd/core, grub/shim e kernel).
- `GET /api/disk/scan?path=<dir>` — Navegação de diretórios com tamanhos.
- `GET /api/disk/suggestions` / `POST /api/disk/cleanup` — Limpeza segura (`journal`, `apt`, `tmp`, `snaps`).
- `GET /api/remote-access/status` / `POST /api/remote-access/:service/action` — SSH, XRDP, VNC e noVNC (`start`, `stop`, `restart`).
- `GET /api/auth/verify` — Valida o token informado.

### Backup
- `GET /api/backup/status` — Status plano (running, bytes, percentual, taxa, histórico).
- `GET /api/backup/destinations` — Destino local + shares SMB montados.
- `GET /api/backup/list?destination=<path>` — Lista backups do destino.
- `POST /api/backup/start` — Inicia backup (`{ destination }`).
- `POST /api/backup/cancel` — Cancela o backup em execução (apenas o PID próprio).
- `GET /api/backup/backups/:name?destination=<path>` — Download do arquivo.
- `DELETE /api/backup/backups/:name?destination=<path>` — Remove o arquivo e o checksum.
- `GET|POST /api/backup/schedule` e `PUT|DELETE /api/backup/schedule/:id` — Agendamentos em cron real (`minuto hora dia mês dia-semana`).
- `GET|POST /api/backup/shares`, `PUT|DELETE /api/backup/shares/:id` — Compartilhamentos SMB.
- `POST /api/backup/shares/:id/mount` | `/unmount` — Monta/desmonta o share.

Cada backup concluído é verificado com `tar -tzf`, recebe um checksum SHA-256 ao lado do arquivo e entra no histórico (últimas 20 execuções, 10 exibidas na interface).

---

## 📄 Licença

Distribuído sob a licença MIT. Desenvolvido por [Brodrigos](https://github.com/brodrigos).

---

## 📋 Changelog & Histórico de Versões

### 🧩 v2.0.0 (Versão Atual) — Apps na distro instalada e processos sem root
- **Aplicativos cross-distro**: a lista e a remoção detectam snap, dpkg/apt (Debian/Ubuntu), rpm com dnf/zypper/rpm (Fedora, RHEL, openSUSE), pacman (Arch) ou apk (Alpine) em vez de exigir snap; cada linha mostra a origem e a remoção usa o gerenciador do pacote (`{ name, manager }`).
- **Processos sem root**: encerrar um processo do próprio usuário não exige mais root — PID 1 e o próprio painel continuam protegidos e sinais inválidos seguem 400.
- **Pacotes essenciais protegidos**: a remoção recusa systemd, glibc/libc, sudo/doas, o próprio snap (`snapd` e `core`), o bootloader (`grub`, `grub2`, `grub-*`, `grub2-*` e `shim`/`shim-signed`) e o kernel (`linux`, `linux-image-*`, `linux-lts`, `linux-edge` e `linux-virt` do Alpine, `kernel-*`) com 400, e a tabela marca essas linhas como "Essencial" em vez de mostrar o botão.
- **Testes**: `test/apps-distro.test.js` cobre a detecção e os parsers de cada gerenciador; `test/modules.test.js` valida a finalização de um processo do usuário e o `manager` desconhecido.

### 🧩 v1.9.0 — Root e limpeza em qualquer distro
- **Root obrigatório**: o `install.sh` já exige `sudo` e o serviço systemd roda como root. Sem root, o painel mostra um aviso na barra e as ações privilegiadas respondem 403 com instrução, em vez de falharem com "permission denied".
- **Limpeza de disco cross-distro**: o cache de pacotes é limpo pelo gerenciador detectado — APT (`apt-get clean`), DNF (`dnf clean all`), Zypper (`zypper clean --all`), Pacman (`pacman -Sc`) ou APK (`apk cache clean`); a sugestão mostra só o gerenciador presente no sistema.
- **Ações protegidas**: limpar disco/cache, remover apps, agir em serviços e backup/SMB checam root antes de executar e explicam como corrigir; processos do próprio usuário são encerrados sem root.
- **Testes**: `test/disk-distro.test.js` cobre a detecção do gerenciador (incluindo prioridade e ausência), e o contrato de status valida `os.root`.

### 🧩 v1.8.0 — Padrão sem token
- **Sem token por padrão**: o painel abre direto, sem tela de login; a API responde sem `Authorization` e o log avisa do risco. Para exigir token, use `PANEL_AUTH=on` (o token é gerado em `.panel-token`) ou defina `PANEL_TOKEN`, que liga a autenticação sozinho; `PANEL_AUTH=off` desliga de novo.
- **Testes**: `test/auth-default.test.js` sobe o servidor sem `PANEL_AUTH` e sem `PANEL_TOKEN` e valida `authDisabled`, API aberta e ausência de `.panel-token`; `test/auth-off.test.js` cobre o desligamento explícito.
- **Instalação**: o `install.sh` avisa que o painel começa aberto e como habilitar o token no serviço systemd.

### 🧩 v1.7.0 — Ícone da distro e acesso sem token
- **Ícone da distro**: a barra superior identifica a distribuição por `/etc/os-release` (`ID`, `ID_LIKE` e derivados) e troca a logo e o favicon para o ícone correspondente em `public/distros/` (25 distros; fallback no Tux).
- **Token opcional**: `PANEL_AUTH=off` desativa a autenticação por completo — a API responde sem `Authorization`, o frontend pula a tela de login e o log avisa do risco.
- **Barra superior enxuta**: removida a linha "Desktop principal" abaixo do nome; ficam só o título e o ícone da distro.
- **Testes**: `test/distro.test.js` cobre ID, `ID_LIKE`, nome e aliases (`arch`, `pop`, `centos-stream`, `rhel`, `raspbian`…) e confere que os 25 SVGs existem; `test/auth-off.test.js` sobe o servidor com `PANEL_AUTH=off` e valida `authDisabled`, API sem `Authorization` e ausência de `.panel-token`.
- **Aviso**: o README destaca que `PANEL_AUTH=off` libera também as ações destrutivas (processos, disco, apps, backup e SMB), recomendando `HOST=127.0.0.1` ou uma regra de firewall.

### 🎨 v1.6.0 — Personalização: temas e fundos
- **Tema de cores**: seis cores de destaque (ciano, azul, verde, violeta, âmbar e rosa) que trocam `--accent-cyan`/`--accent-rgb` no `:root` e valem para todos os módulos — títulos, abas ativas, botões, barras de progresso e foco.
- **Fundo animado padrão**: "Aurora" (gradientes desfocados em movimento lento) e a variante "Fluxo", em CSS puro; as animações são desligadas com `prefers-reduced-motion`.
- **Papéis de parede**: presets Montanhas, Abstrato e Cidade em `public/backgrounds/`, com véu escuro para manter a leitura dos ícones.
- **Upload de imagem**: JPG/PNG/WebP até 8 MB; a imagem é redimensionada no navegador (máx. 1600 px) e guardada no `localStorage`, com novas tentativas em 1280/1024 px se o espaço acabar.
- **Escopo**: a cor acompanha o usuário em todos os módulos; o fundo aparece apenas na tela principal. Tudo fica em `localStorage['linux-monitor-theme']` e é restaurado ao abrir o painel.
- **Interface**: botão "🎨 Personalizar" na barra superior, com seletor de cor, cartões de fundo, envio de arquivo e "Restaurar padrão"; a saudação que ficava acima dos ícones foi removida.

### 🖥️ v1.5.0 — Desktop compacto e revisão dos módulos
- **Área de trabalho em grade**: os cards grandes deram lugar a ícones de 96px com o nome logo abaixo, em grade de 3 colunas (2 em telas estreitas); a descrição de cada módulo aparece apenas no tooltip.
- **Frontend dividido**: `public/app.js` (núcleo) e `public/backup.js` (backup), com helpers compartilhados em `window.LM`, um único poll de 3 s no backup e sem recarregar destinos/agendamentos a cada login.
- **Registro explícito de módulos**: `modules/plugin-manager.js` foi removido; `server.js` registra cada módulo diretamente.
- **systemd tolerante**: novo `modules/systemctl.js` com fallback para systemd antigo (sem `--plain`/`--no-legend`) e detecção de units instaladas via `list-unit-files`.
- **Acesso remoto**: serviços não instalados aparecem como "Não instalado", sem botões de ação; o casamento aceita `xrdp` e `xrdp.service`.
- **Varredura de disco**: mede até 2.000 itens e mostra os 300 maiores com aviso de truncamento; bloqueia `/proc`, `/sys`, `/dev` e subcaminhos.
- **Limpeza de disco**: resposta com `partial` e `results`, detalhando etapas que falharam.
- **Testes**: 17 testes (`node --test`) cobrindo módulos e backup.

### 🧹 v1.4.0 — Correção dos módulos e interface enxuta
- **Contratos corrigidos**: `/api/status` e o SSE agora entregam carga, temperatura, uptime, swap e percentual de memória que a interface realmente lê.
- **Serviços e processos**: rotas e formatos alinhados (`active`, `sub`, `description`, `processes`), uma única chamada ao `systemctl` e ações sem shell (fim da injeção de comando).
- **Módulos que não existiam**: acesso remoto (status/controle de SSH, XRDP, VNC e noVNC) e varredura de disco passaram a responder nos caminhos usados pela interface.
- **Limpeza segura**: `/tmp` só remove itens com mais de 7 dias; sugestões retornam tamanho, contagem e permissão de limpeza.
- **Interface**: todos os módulos usam abas, tabelas compactas e botões discretos; o terminal SSH falso e a senha embutida no HTML foram removidos.
- **Testes**: `npm test` cobre agora todos os módulos, além do backup.

### 🔐 v1.3.0 — Segurança, confiabilidade e agendamento real
- **Autenticação por token** em toda a API, com tela de login, CORS aberto removido e token persistido em `.panel-token` (`600`).
- **Destino realmente aplicado**: backups são gravados no destino escolhido (local ou share SMB montado), com validação de caminho, `700` no diretório e checagem de espaço livre.
- **Processo de backup robusto**: `spawn` sem shell, `stderr` drenado (sem deadlock), cancelamento restrito ao PID do próprio backup, estado persistido em `backup-state.json` e reconciliação após restart.
- **Verificação e checksum**: `tar -tzf` após a compactação e SHA-256 ao lado do arquivo; falha na verificação remove o backup inválido.
- **Retenção automática** por destino (padrão 10), com remoção dos arquivos mais antigos e seus checksums.
- **Agendamento real** com `node-cron`: validação de expressão, edição, `lastRun`/`lastStatus`, destino por agendamento e migração do formato antigo.
- **Histórico de execuções** na interface, com status, tamanho, duração, checksum e erro.
- **SMB**: credenciais em arquivos `0600` fora do JSON, montagem automática no boot e shares montados disponíveis como destino.
- **Testes de API** (`npm test`) cobrindo autenticação, traversal, CRUD, retenção, checksum e execução real de `tar`.

### 🖥️ v1.2.1 — Melhorias no Sistema de Backup & NAS
- **Barra de Progresso e Taxa de Transferência**: Exibição de barra de progresso animada, tamanho atual do arquivo, taxa de criação em **MB/s** e tempo estimado de conclusão (ETA) durante backups manuais.
- **Cancelamento com Limpeza Automática**: Botão *"🛑 Cancelar Backup"* que encerra o processo de compactação em segundo plano e remove automaticamente o arquivo `.tar.gz` parcial/incompleto do NAS.
- **Exclusão de Backups**: Botão *"Excluir"* em cada arquivo listado para remoção definitiva do backup do NAS Synology.
- **Seleção de Destino de Backup**: Dropdown para escolher onde o backup será gravado (NAS Synology, partições locais ou diretório customizado) via novo endpoint `GET /api/backup/destinations`.
- **Nome de Arquivo Aprimorado**: Nomenclatura agora usa hostname real (ex: `rodrigo-Lava`), distro detectada via `/etc/os-release` e versão do sistema, eliminando valores genéricos como `linux-unknown`.
- **Interface de Agendamento Restaurada**: UI completa de agendamento de backups automáticos (nome, dia da semana, hora, minuto, ativar/pausar/excluir) integrada com backend `/api/backup/schedule`.
- **Coluna de Progresso no Agendamento**: Cada linha da tabela de agendamentos exibe o percentual de conclusão em tempo real (barra mini + porcentagem) quando um backup agendado está em execução, via `scheduleId` retornado em `GET /api/backup/status`.
- **Taxa de Transferência (MB/s)**: Cálculo em tempo real da velocidade de gravação baseado no tamanho do arquivo e tempo decorrido desde o início do backup.

### 🖥️ v1.2.0 (Versão Anterior) — Reestruturação Visual Estilo Desktop Modular
- **Interface Desktop com Ícones de Lançamento**: Substituição do sistema de abas por uma Área de Trabalho interativa com ícones dedicados para cada módulo (`Hardware`, `Gerenciador de Tarefas`, `Aplicativos Instalados` e `Backup & NAS`).
- **Gerenciador de Janelas Modulares**: Cada módulo abre como uma janela própria com botão de *"Fechar / Voltar ao Desktop"*, além do botão global de retorno no topo.
- **Carregamento Otimizado por Módulo**: Os dados de cada seção (serviços/processos, apps instalados, backups remotamente montados no NAS) agora são carregados sob demanda apenas quando o módulo correspondente é aberto.

### 🚀 v1.1.0 — Sistema Completo de Backup & Recuperação (NAS)
- **Montagem Automática e Persistente do NAS**: Função `ensureNasMounted` em `server.js` verificando e montando o share CIFS (`//192.168.1.130/backup`) com permissões adequadas (`uid=rodrigo,gid=rodrigo`) para evitar erros de permissão (`EACCES`).
- **Backup Estilo Imagem de Disco**: Compactação e empacotamento com padrão de nomenclatura cross-distro: `[hostname]-[distro]-[versao]-[timestamp].tar.gz`.
- **Trava de Concorrência (Mutex Lock)**: Variável `backupRunning` para impedir execuções simultâneas via `tar` (retorna HTTP 409 Conflict ou pula execuções automáticas se ocupado).
- **Agendamento Automático**: Interface e rotinas configuráveis de backup salvas em `backup-schedule.json`.
- **Nova Aba no Frontend**: Aba dedicada *"Backup & Recuperação (NAS)"* em `public/index.html` e gerenciada por `public/app.js`.

### 🛠️ Versões Anteriores / Melhorias Recentes
- **Gerenciador de Aplicativos Dedicado**: Migração do gerenciador de apps para uma aba própria e sincronização de deployment em `server.js`.
- **Sugestões de Limpeza de Disco**: Adição de limpeza segura para logs do `journal`, pacotes `snap` antigos, cache `apt` e arquivos temporários `/tmp` com confirmação.
- **Limpeza de Cache de RAM (`drop_caches`)**: Mecanismo seguro de liberação de cache de memória sem impactar processos ativos.
- **Scanner de Diretórios de Armazenamento**: Modal interativo de escopo de diretórios com navegação em árvore (*drill-down*) e migalhas de pão (*breadcrumbs*).
- **Ordenação Interativa de Tabelas**: Suporte a ordenação ascendente e descendente nos cabeçalhos das tabelas de serviços e processos.
- **Monitoramento de Memória para Serviços**: Acompanhamento detalhado do consumo de RAM por serviço do sistema.
