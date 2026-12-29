# Ícones do PWA

Saem de `bun apps/mobile/scripts/icon/generate.ts`, junto com o ícone do app e
os favicons. Não edite à mão: regere se a marca mudar.

| Arquivo | O que é |
| -- | -- |
| `icon-192.png` | `purpose: any`, o ladrilho de canto arredondado |
| `icon-512.png` | `purpose: any`, o ladrilho de canto arredondado |
| `icon-maskable-512.png` | `purpose: maskable`: fundo a sangria e a marca a 66% do lado, com a bola dentro do círculo de segurança de 80% |

O maskable existe porque o Android recorta o ícone dentro de um círculo. Sem
fundo a sangria, o recorte deixa um anel branco em volta da marca.
