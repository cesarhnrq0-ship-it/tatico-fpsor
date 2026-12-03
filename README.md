# Tático FPS — tiro tático multiplayer no navegador

FPS 3D estilo Valorant/CS:GO feito com **Three.js** + **PeerJS (WebRTC)**. Roda 100% no GitHub Pages, sem servidor pago.

## Arquitetura
- **Host autoritativo P2P:** quem clica em "Criar Sala" vira o host. O navegador dele roda as regras (rounds, economia, dano, spike) e repassa tudo pros outros.
- **Clientes:** conectam direto no host pelo código de 5 letras ou pelo link `?sala=CÓDIGO`.
- **Sinalização:** o servidor público gratuito do PeerJS só apresenta os navegadores. Depois disso o tráfego vai direto de um PC pro outro (WebRTC).
- **Movimento:** cada cliente simula o próprio movimento e envia a posição 20x/s. O host junta tudo e manda um snapshot 20x/s.
- **Tiros:** o cliente faz o raycast e avisa o host. O host confere (vivo, time, arma, distância, cadência) e aplica o dano.

| Arquivo | O que faz |
|---|---|
| `index.html` | Telas (menu, lobby, HUD, loja, placar, pausa, config) |
| `style.css` | Visual |
| `main.js` | Render, controles FPS, física, armas no cliente, HUD, efeitos |
| `network.js` | PeerJS + lógica do host (rounds, economia, spike, dano) |
| `map.js` | Mapa procedural, texturas em canvas, colisão |
| `weapons.js` | Arsenal, loja, dano e modelos 3D das armas |
| `audio.js` | Sons procedurais com a Web Audio API |

## Publicar no GitHub Pages
1. Crie um repositório **público** em https://github.com/new (ex.: `tatico-fps`).
2. Clique em **"uploading an existing file"**, arraste os 7 arquivos (e este README) e clique em **Commit changes**.
3. Vá em **Settings → Pages**. Em *Source*, escolha **Deploy from a branch**, branch **main**, pasta **/(root)** e clique em **Save**.
4. Espere 1–2 minutos. O link vai aparecer no topo da mesma página: `https://SEU-USUARIO.github.io/tatico-fps/`.
5. Abra o link, digite seu nome e clique em **Criar Sala**. No lobby, clique em **Copiar link de convite** e mande no WhatsApp/Discord. Seus amigos só precisam abrir o link, digitar o nome e clicar em **Entrar**.

> Para testar sozinho antes, abra o link em duas abas: crie a sala numa e entre na outra.

## Controles
WASD mover · Espaço pular · Shift andar em silêncio · **C** (ou Ctrl) agachar · R recarregar · B loja · E (segurar) plantar/desarmar · 1/2/3 primária/pistola/faca · 4 fumaça · 5 flash · Q última arma · roda do mouse troca de arma · botão direito: zoom da sniper · Tab placar · Esc pausa.

> Prefira **C** para agachar: Ctrl+W fecha a aba no navegador (o jogo pede confirmação antes de sair).

## Regras
- Vence quem fizer 7 rounds. Troca de lados depois do round 6.
- Fase de compra de 15 s (congelado na base), combate de 1:45, spike explode em 40 s, plantar leva 4 s e desarmar leva 7 s.
- Economia: começa com $800. Abate +$200, vitória +$3000, derrota +$1900 (+$500 por derrota seguida, máx. $2900), plantar +$300 pro time, desarmar +$300.
- Dano: cabeça 4x, tronco 1x, pernas 0,75x. O colete absorve 66% do dano até acabar.

## Se alguém não conseguir conectar
Algumas redes (4G de operadora, redes corporativas) bloqueiam conexão P2P direta. Nesse caso, adicione um servidor **TURN** na lista `ICE_SERVERS` em `network.js` (o Metered.ca e o Twilio têm planos gratuitos).
