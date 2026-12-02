# 03 — Dependency injection

Contrôleur mince, service métier, dépôt en mémoire et service d'audit : une
chaîne d'injection complète avec des singletons et des hooks de cycle de vie.

## Lancer

```bash
bun run dev:di
```

Serveur : **http://localhost:5713**, préfixe `/api`.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/tasks` | Liste des tâches |
| `GET` | `/api/tasks/:id` | Détail ou `404 TASK_NOT_FOUND` |
| `POST` | `/api/tasks` | Création (`201`) |
| `PATCH` | `/api/tasks/:id` | Mise à jour partielle |
| `DELETE` | `/api/tasks/:id` | Suppression (`204`) |
| `GET` | `/api/audit` | Dernières actions enregistrées |

```bash
curl -X POST http://localhost:5713/api/tasks \
  -H 'content-type: application/json' \
  -d '{"title":"Écrire un exemple"}'
curl http://localhost:5713/api/tasks
curl http://localhost:5713/api/audit
```

## Ce que montre l'exemple

- `@Injectable(SINGLETON)` sur le dépôt, le service et l'audit.
- `@Inject(...)` dans les constructeurs (`TasksService`, `TasksController`).
- Une chaîne complète : contrôleur → service → dépôt + audit.
- Le service lève une erreur métier (`TaskNotFoundError`) ; le contrôleur la
  traduit en `HttpException` avec un code stable (`TASK_NOT_FOUND`).
- Hooks `onInit`, `onMount` et `onUnmount` exécutés par le conteneur.
- `Injection` (`raiton/core`) permet de résoudre et d'inspecter les instances.

## Tests

```bash
bun run test
```

Les tests résolvent le singleton, vérifient son identité, son état de montage et
le parcours HTTP complet. Le dépôt est vidé avant chaque test.
