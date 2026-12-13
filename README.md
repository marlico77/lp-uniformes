# LP de Pedido de Uniformes — Clube Tribo de Davi

Landing page oficial para coleta de pedidos de camisetas do **Clube de Desbravadores Tribo de Davi**, com tabela de medidas interativa (Infantil `N2`–`N16` e Adulto `P`–`G4`), carrinho dinâmico (`R$ 65,00` por camisa) e gravação direta no banco PostgreSQL do projeto (`uniform_lp_orders`).

## Funcionalidades
- Identidade visual oficial do Clube Tribo de Davi (`Outfit`, paleta `#111111` / `#1c1c1c` / `#e50914`).
- Tabela de medidas interativa com guia *Onde Medir a Peça* (**Infantil** primeiro, seguido de **Adulto**).
- Carrinho de pedido com preço unitário de **R$ 65,00**, cálculo automático ao adicionar/aumentar/diminuir/remover camisas de qualquer tamanho.
- Armazenamento seguro no PostgreSQL compartilhado com o sistema `gestao-financeira` (tabela `uniform_lp_orders`), com geração de protocolo (`#UNI-0001`).
- Layout responsivo otimizado para celular.

## Configuração e Execução

1. Copie `.env.example` para `.env` e informe a `DATABASE_URL` do PostgreSQL do projeto:
   ```bash
   cp .env.example .env
   ```
2. Instale as dependências:
   ```bash
   npm install
   ```
3. Inicie o servidor:
   ```bash
   npm start
   ```

A aplicação criará/verificará automaticamente a tabela `uniform_lp_orders` ao subir e ficará disponível em `http://localhost:3000/`.

## Testes
```bash
npm test
```
