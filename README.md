# Copies — préparation et correction des examens

Application HTML/CSS/JavaScript locale, à ouvrir par double-clic sur **index.html dans Chrome**. Aucun serveur ni installation n'est nécessaire. Les bibliothèques PDF et le moteur PaddleOCR sont inclus ; seules les actions GPT nécessitent Internet.

Après clonage du dépôt, créer la configuration personnelle :

```sh
cp config.example.js config.local.js
```

La clé peut ensuite être saisie dans **Réglages GPT**, ou dans ce fichier local.
`config.local.js`, les copies et listes du dossier `exemple/`, les fichiers PDF et
CSV, et les résultats générés dans `tests/artifacts/` sont exclus de Git. Placer
les sauvegardes JSON dans `sauvegardes/` ou `exports/`, également exclus. Conserver
les sources des tests, le dossier `vendor/` et ses licences dans le dépôt. Les
copies d’exemple sont à remettre localement pour les tests qui les utilisent.

L’exclusion de Git ne protège pas un fichier publié sur un serveur web. Avant un
hébergement public, déplacer la clé API vers le serveur PHP : une clé présente
dans un JavaScript chargé par le navigateur est accessible aux visiteurs.

## Préparer un examen

1. Cliquer sur la carte **+** dans **Mes examens**, ou sur **Créer un examen** dans la liste vide, et saisir son nom. Le crayon à droite du titre, dans **Mes examens**, permet de renommer l’examen. Le titre du menu de gauche est un simple affichage.
2. Importer la **feuille réponse vierge en PDF**, ou la déposer dans le lecteur. Les PDF multipages sont pris en charge, jusqu'à 80 Mo.
3. Choisir **Prénom Nom** dans la liste des zones puis tracer un cadre autour de l'emplacement de l'identité. Une seule zone d'identité est conservée pour l'examen.
4. Cliquer sur **Ajouter une question**, sous la liste des zones, puis tracer sa première zone de réponse. Dans sa configuration, **Ajouter une zone de réponse** permet de tracer d’autres cadres pour cette même question, sur la même page ou après avoir changé de page dans le lecteur.
5. Renseigner l'intitulé, l'énoncé, la description de la réponse attendue, les points et les critères du barème.
6. Ajouter les autres questions. Cliquer sur une question dans la liste pour retrouver sa page et sa configuration.

Les modifications d’une question sont sauvegardées automatiquement en brouillon, même si elles sont encore incomplètes. **Confirmer les modifications** applique son intitulé, ses zones, son énoncé, sa réponse attendue et son barème. **Annuler les modifications** rétablit sa dernière configuration confirmée. Un changement de question, de phase ou une fermeture conserve les brouillons ; la coche **Configuration** disparaît tant qu’une question reste à confirmer. Elle apparaît lorsque le PDF, l’identité et toutes les questions sont entièrement configurés et confirmés. Les onglets **Copies**, **Attribution**, **Correction**, puis **Résultats et exports**, permettent d’importer, d’identifier, de corriger les copies et d’exporter les notes.

Le logo **copies**, en haut du menu de gauche, ramène à **Mes examens**. Les étapes de l’examen sont accessibles dans ce menu, avec **Réglages GPT** tout en bas. Une coche indique les étapes complètes ou validées ; elle est recalculée si les zones, les attributions ou les corrections changent.

Dans **Mes examens**, l’icône de duplication en bas à droite de chaque carte crée un nouvel examen nommé **« Titre — copie »**. Elle reprend uniquement la configuration : feuille réponse vierge, zones, questions, énoncés, réponses attendues, points et barèmes, même incomplets. Les lots de copies, la liste des étudiants, les attributions et les corrections ne sont pas repris. Les deux examens restent indépendants.

À côté, l’icône de téléchargement exporte la **sauvegarde complète en JSON** de l’examen, avec ses copies, attributions et corrections, directement depuis la liste. L’icône de corbeille supprime l’examen après confirmation de son titre et des données concernées. La suppression se fait depuis ces cartes.

Le barème est **additif, avec des critères notés en tout ou rien** : un critère parfaitement validé rapporte exactement tous ses points ; sinon, il rapporte zéro. Aucun point partiel n’est attribué dans un critère. Les pondérations décimales restent possibles (par exemple, un critère vaut 1,5 point : il rapporte 0 ou 1,5 point). La somme des pondérations doit être égale au total de la question. Une incohérence est signalée sans effacer le brouillon.

## Ajuster les zones

- Cliquer sur une zone ou sur son entrée dans la liste pour la sélectionner.
- Déplacer le cadre ou tirer ses coins pour le redimensionner.
- À la souris, le déplacement ou le redimensionnement commence après un mouvement d’au moins 4 pixels à l’écran, quel que soit le zoom. Les petits mouvements conservent exactement le cadre d’origine, sans sauvegarde ni remise en cause des corrections. Cette protection s’applique aussi aux cadres ajustés dans **Copies**.
- Utiliser les flèches du clavier lorsque le cadre a le focus ; Maj accélère le déplacement.
- Contrôler les cadres directement sur la feuille réponse, puis confirmer les modifications de la question. Un cadre modifié en brouillon ne change pas les recadrages utilisés pour les copies et leurs corrections.
- Pour une question ayant plusieurs zones, cliquer sur **Zone N · page P** dans **Zones de réponse** pour sélectionner son cadre et retrouver sa page. **Retirer** supprime uniquement ce cadre. Échap annule l’ajout d’une zone.
- La touche Supprimer retire le cadre sélectionné, en conservant la configuration de la question. Sélectionner la question sans zone puis dessiner son nouveau cadre.
- Le zoom ne change pas les coordonnées de la zone. La page et les coordonnées normalisées sont enregistrées.

Remplacer le PDF demande confirmation. Si des lots sont déjà associés à l’examen, le remplacement du gabarit est bloqué : conserver cet examen et en créer un autre, ou supprimer ses lots après les avoir exportés. Les zones sont alors effacées pour être redessinées sur le nouveau document ; les questions, énoncés, réponses attendues et barèmes sont conservés. Un PDF invalide ne remplace pas le document précédent.

## Importer les lots de copies

1. Ouvrir un examen puis l’onglet **Copies**. Une feuille réponse doit avoir été importée pour connaître le nombre de pages attendu par étudiant.
2. Cliquer sur **Importer un lot PDF**, ou déposer un PDF dans cet onglet. Plusieurs fichiers peuvent être choisis : chacun devient un lot distinct. Les imports suivants complètent l’examen.
3. Le contenu imprimé des pages est recalé automatiquement sur le gabarit, localement et sans LLM. Vérifier ensuite le découpage proposé. Par exemple, un PDF de 8 pages avec un gabarit de 2 pages produit 4 copies : 1–2, 3–4, 5–6 et 7–8.
4. Ouvrir une copie depuis sa vignette, vérifier ses pages et les cadres du gabarit, puis ajuster si nécessaire.
5. Cliquer sur **Valider le lot** une fois le découpage et les zones vérifiés. Cette validation prépare l’étape d’attribution ; elle n’identifie et ne note pas encore les étudiants.

Les lots restent dans leur ordre d’import. Le même PDF n’est pas ajouté deux fois à un examen : la comparaison repose sur une empreinte SHA-256 calculée localement. Un fichier invalide n’empêche pas l’import des autres fichiers sélectionnés.

### Vérifier le découpage

Le panneau **Vérifier le découpage** est replié après l’importation. Ouvrez-le pour consulter ou modifier les groupes : chaque ligne contient les pages source d’une copie. Leur ordre est celui des pages du gabarit : `4, 3` inverse les deux pages d’une copie. Les virgules, espaces, points-virgules et plages comme `1-3` sont acceptés.

- Ajouter ou retirer des groupes de copies, puis **Appliquer le découpage**.
- Renseigner les pages de garde ou pages blanches dans **Pages ignorées**. **Recalculer les groupes** reforme des groupes réguliers en écartant ces pages ; appliquer ensuite ce découpage.
- Les pages en doublon sont refusées à l’application. Les pages non attribuées et les copies incomplètes sont signalées ; elles doivent être corrigées avant de valider le lot.
- Les brouillons de découpage sont sauvegardés même s’ils contiennent une erreur. Ils restent distincts du dernier découpage appliqué, et sont retrouvés après fermeture.

Toutes les pages doivent être attribuées une seule fois à une copie ou être explicitement ignorées. Chaque copie doit avoir autant de pages que le gabarit pour valider le lot.

### Aligner les scans et les zones

Les copies scannées peuvent présenter une impression réduite, des marges différentes et une légère inclinaison. Reporter les pourcentages du gabarit ne suffit pas dans ce cas. L’application compare les textes et traits imprimés avec la feuille réponse, puis estime une échelle, un décalage et un faible redressement. Les écritures ajoutées sont tolérées par ce calcul ; aucun texte manuscrit n’est reconnu ou envoyé à un service.

- Les **nouveaux imports** sont recalés automatiquement.
- Pour un **lot déjà importé**, cliquer sur **Recaler ce lot**, puis vérifier les cadres et valider à nouveau le lot. Il n’est pas nécessaire de réimporter le PDF.
- Les **zones retouchées individuellement** sont conservées sur le même contenu scanné, sans bloquer le recalage des autres questions de la page. Les anciennes retouches de la zone d’identité sont prises en charge. Si des réglages **globaux** (angle, décalage, échelle) ont été modifiés manuellement, leur remplacement demande confirmation avec les valeurs avant/après.
- **Recaler cette page** traite uniquement la page affichée et conserve ses zones retouchées individuellement. Les changements de réglages globaux manuels sont proposés pour confirmation après le calcul ; si les repères ne sont pas reconnus, les réglages précédents sont conservés.
- Si les repères sont insuffisants, les proportions trop différentes ou la correspondance incertaine, l’application le signale et ne propose pas de déplacement automatique arbitraire. Corriger l’orientation si nécessaire, puis réessayer ou ajuster les cadres manuellement.
- **Annuler le recalage** ou Échap interrompt le calcul sans appliquer de transformation partielle. Pendant un import, le PDF reste importé avec les coordonnées du gabarit ; le recalage pourra être relancé ensuite.

Le calcul utilise les repères imprimés de toute la page ; il corrige donc la zone d’identité et les zones des questions ensemble. Il ne modifie ni les octets du PDF ni les coordonnées définies dans le gabarit. Les ajustements et leur origine sont inclus dans la sauvegarde de l’examen.

Dans une copie, les réglages s’appliquent uniquement à la **page source affichée** :

- orientation par quarts de tour et redressement fin de −10° à +10° ;
- décalage horizontal/vertical des cadres et échelle par rapport au centre de la page ;
- déplacement et redimensionnement de chaque cadre, à la souris, au clavier ou par ses coordonnées ;
- aperçu PNG exact du recadrage corrigé, calculé localement.

**Réinitialiser cette page** annule ses réglages ; **Reprendre la zone du gabarit** annule uniquement l’ajustement individuel du cadre sélectionné. Les réglages globaux de la page restent alors actifs.

Les PDF originaux et le gabarit ne sont pas modifiés. Le recadrage utilise le rendu après correction d’orientation et de redressement. Les zones qui débordent de la page sont signalées et empêchent la validation. En modifiant le découpage, les ajustements individuels d’une page qui change de position dans le gabarit sont réinitialisés ; sa correction d’orientation et ses réglages manuels globaux sont conservés. Un recalage automatique lié à une autre position dans le gabarit est retiré ; relancer alors **Recaler ce lot**.

Modifier les cadres d’un lot ou confirmer une modification des zones du gabarit nécessite une nouvelle vérification du lot. Les zones en brouillon ne changent pas les cadres des copies. Modifier le titre du lot ou naviguer dans ses copies ne retire pas sa validation.

Aucun appel LLM ou autre accès réseau n’est effectué pendant l’import, l’affichage ou l’ajustement. Les PDF des copies sont stockés localement, séparément des métadonnées de découpage et d’alignement.

## Attribuer les étudiants

1. Vérifier les cadres et **Valider le lot** dans **Copies**, puis ouvrir **Attribution**. Chaque ligne affiche l’extrait « Prénom Nom » et l’identité associée. L’icône d’agrandissement à droite de **Modifier** ouvre une fenêtre centrée sur la zone « Prénom Nom ». Le bouton **−** révèle progressivement les alentours jusqu’à la page entière ; le bouton **+** rapproche et agrandit la zone. L’orientation, le redressement et les ajustements de la copie sont respectés, sans modifier la zone ni l’attribution. Pour ajuster les cadres, ouvrir l’onglet **Copies**.
   Si le lot n’est pas encore validé, Attribution indique le nombre de copies à vérifier et explique le blocage. **Vérifier le lot dans Copies** ouvre directement la copie concernée ; vérifier le découpage et les zones puis cliquer sur **Valider le lot**. Les questions et la liste d’étudiants peuvent encore être absentes : elles ne bloquent pas l’identification.
2. Facultatif : **Importer un CSV** avec deux colonnes, et une troisième colonne **Email** facultative pour l’envoi des copies. Virgule, point-virgule et tabulation sont acceptés, ainsi que UTF-8 et Windows-1252. Vérifier l’aperçu, l’ordre **Prénom, Nom** ou **Nom, Prénom** (l’email reste en troisième colonne), et la présence éventuelle d’une ligne d’en-tête. Sans en-tête, la première ligne reste un étudiant. Limites : 5 Mo et 10 000 étudiants. Les homonymes restent des entrées distinctes, repérées par leur ligne du CSV.
3. La reconnaissance utilise uniquement **PaddleOCR · local**, sans sélection de moteur ni réglage GPT pour les identités. PaddleOCR ne demande aucune clé : ses modèles multilingues PP-OCRv6 small et ses bibliothèques sont embarqués dans `vendor/paddle.local.js`, chargé uniquement à la première lecture. Les pixels sont traités dans un Worker local, sans accès réseau. **Lancer l’identification**, dans Attribution, démarre les lectures manquantes, en erreur ou anciennes ; aucun traitement ne démarre à l’import des copies, à l’ouverture de l’onglet ou au changement de liste. La file traite une copie à la fois et enregistre chaque résultat. **Arrêter la lecture** ou Échap interrompt le traitement en cours ; **Lancer l’identification** reprend les lectures restantes. Après une première lecture, **Relancer l’identification** permet de relire toute la sélection, même si les identités ont déjà été reconnues, notamment après un ajout ou un remplacement du CSV. Les attributions validées ou manuelles sont conservées dans les deux cas. Aucun bouton de lecture ou de relecture n’est affiché dans les lignes.
4. Les correspondances suffisamment fiables sont **enregistrées automatiquement**, sans validation supplémentaire. Le rapprochement avec la liste est effectué localement : accents, ponctuation, ordre des noms et petites erreurs de transcription sont tolérés. Les attributions enregistrées avec une correspondance approchée ou un doublon restent **À vérifier**. Toute copie sans attribution enregistrée figure sous **Identité à indiquer**, y compris lorsqu’un nom est proposé mais que la correspondance est ambiguë ou la lecture incertaine. Un nom proposé n’est pas encore attribué ; le choisir l’enregistre. Un homonyme n’est pas choisi automatiquement.
5. Le crayon **Modifier**, à droite du nom, remplace celui-ci par une recherche dans la liste locale, directement dans la ligne. Cliquer sur un étudiant l’attribue et l’enregistre immédiatement. Au maximum trois propositions sont affichées sous le champ ; précisez la recherche pour retrouver les autres étudiants. Les homonymes affichent leur numéro de ligne. Pour une saisie libre, indiquer **Prénom Nom** puis choisir **Utiliser « … »** ou appuyer sur Entrée ; Échap annule la modification. Les attributions ainsi choisies ou modifiées sont classées **Attribution manuelle** et restent prioritaires lors des relectures. Une identité partielle est possible. L’icône œil, à droite de **Modifier**, ouvre la copie.
6. Filtrer par lot, nom ou par l’une des cinq catégories : **Correspondance exacte**, **À vérifier**, **Identité à indiquer**, **Validées**, **Attribution manuelle**. **Identité à indiquer** regroupe toutes les copies sans attribution enregistrée, comme les identités restant à attribuer dans les résultats et le CSV. Un champ de recherche est affiché directement à la place du nom, sans cliquer sur **Modifier** ; il est prérempli avec le nom proposé lorsqu’il existe, accompagné de la mention **Nom proposé, à confirmer**. Choisir une proposition ou saisir **Prénom Nom** puis appuyer sur Entrée enregistre l’attribution et la rend disponible dans les résultats et les exports. Échap efface la saisie et conserve le champ disponible. Les attributions existantes devenues périmées restent **À vérifier**. Une attribution manuelle reste dans sa propre catégorie, même si le nom saisi est absent de la liste. **Tous les états** réunit les cinq catégories. Les listes affichent jusqu’à **40 copies par page**, avec des boutons **Précédentes** et **Suivantes** identiques à ceux de la correction. La lecture porte sur toute la sélection filtrée, y compris les pages suivantes. Les numéros de copie, de lot et de page ainsi que la transcription brute ne sont plus affichés à côté du nom. La catégorie **Attribution manuelle** reste disponible dans le filtre, sans indication sous le nom.

Dans le filtre **À vérifier**, un bouton **Valider** apparaît en bas de la dernière page. Il confirme toutes les attributions de la sélection courante (lot et recherche compris), y compris celles des pages précédentes, sans modifier les noms ni les rattachements aux étudiants. Elles rejoignent la catégorie **Validées**, avec une mention **Validée** sous le nom, et restent prioritaires lors des relectures. **Attribution manuelle** reste réservé aux attributions éditées par l’enseignant ; éditer une attribution validée la déplace dans cette catégorie. La distinction est conservée dans les sauvegardes JSON et leur restauration. Vérifier les lots, corriger les attributions périmées et résoudre les doublons avant de valider. Une modification de nom en cours doit être terminée ou annulée. Si la sauvegarde échoue, les validations restent en mémoire et **Réessayer la sauvegarde** permet de les enregistrer.

Avec PaddleOCR, aucune donnée n’est envoyée : ni les modèles, ni les bibliothèques ne sont téléchargés pendant l’utilisation. Aucune erreur ne déclenche un basculement automatique vers GPT. La transcription brute est rapprochée de la liste CSV locale, indépendamment de l’ordre des noms. Sans liste, le texte reconnu est affiché à la place du nom ; **Modifier** permet de saisir l’identité dans l’ordre prénom puis nom. Les scores OCR servent à signaler une lecture incertaine ; ils ne sont pas une probabilité d’attribution correcte. Les écritures cursives difficiles restent à vérifier.

Importer ou remplacer la liste ne lance pas l’identification. Cliquer sur **Relancer l’identification** pour relire les copies et rechercher les correspondances dans la nouvelle liste ; les anciennes correspondances devenues incompatibles restent à vérifier jusque-là. Les attributions validées ou manuelles restent conservées ; leur rattachement à la nouvelle liste n’est refait que pour un nom complet identique et unique. Retirer la liste conserve également les attributions validées ou manuelles et permet une relance sans liste. Les anciennes sauvegardes contenant des lectures GPT restent importables, avec leur provenance, sans réactiver la reconnaissance distante. Toute nouvelle lecture utilise PaddleOCR.

Une modification des pages d’une copie, de l’orientation ou du recadrage d’identité classe ses anciennes données **À vérifier**. Vérifier le nouvel extrait puis relire l’identité ou modifier l’attribution manuelle. Une modification propre à une question ne périme pas l’identité, mais le lot doit être revérifié avant de nouvelles lectures. Réordonner des groupes de pages identiques conserve les identités avec les pages physiques correspondantes.

Les erreurs de connexion, de clé, de quota ou de délai arrêtent la file ; les résultats terminés sont conservés. Une réponse mal formée est signalée sur la copie et n’empêche pas la lecture des suivantes. Les correspondances reconnues et les modifications manuelles sont sauvegardées au fur et à mesure.

## Corriger question par question

1. Dans **Copies**, vérifier le découpage et les zones puis **Valider le lot**. Dans **Configuration**, compléter l’énoncé, la réponse attendue, les points et le barème de chaque question à corriger.
2. Ouvrir **Correction**, choisir une question et consulter son énoncé, sa réponse attendue et son barème. Filtrer éventuellement par lot, note obtenue, état ou étudiant. Par défaut, **Toutes les notes** sont affichées, de la plus basse à la plus haute, avec les copies sans note actuelle à la fin. Les égalités conservent l’ordre des copies. Le filtre **Note obtenue** propose les notes retenues pour la question (y compris zéro) et **Sans note actuelle** ; il porte sur toute la liste avant pagination. Changer de question rétablit **Toutes les notes**. L’identité peut être attribuée plus tard : la notation ne dépend pas du nom.
3. Cliquer sur **Corriger N copies** pour traiter la question choisie. Pour enchaîner toutes les questions, choisir **Toutes les questions restantes** dans le même menu puis cliquer sur **Corriger N réponses**. Seules les réponses encore à corriger sont traitées, avec l’énoncé, la réponse attendue et le barème propres à chaque question ; les questions incomplètes sont signalées et écartées. La correction porte sur toute la sélection filtrée, y compris les pages suivantes (20 réponses affichées par page). Jusqu’à **10 réponses sont envoyées simultanément** par défaut ; le nombre est réglable de 1 à 20 dans **Réglages GPT → Corrections et analyses simultanées**. Chaque résultat est associé à sa réponse et enregistré dès son arrivée, même si les appels se terminent dans un autre ordre. Un nouvel appel démarre dès qu’une place se libère. **Arrêter la correction** ou Échap annule tous les appels en cours et empêche les nouveaux envois. Relancer reprend les corrections manquantes ou en erreur, en conservant les résultats déjà obtenus et les notes manuelles.
4. Les notes GPT sont enregistrées automatiquement. Relire la note et le commentaire à côté de l’extrait. Sur la **dernière page**, cliquer sur **Valider** pour confirmer toutes les réponses de la sélection filtrée, y compris les pages précédentes. Le filtre **Validées** regroupe les notes GPT acceptées et les notes manuelles actuelles. Dès que l’enseignant enregistre une modification de note ou de justification, la réponse est considérée comme validée, apparaît dans **Validées** et quitte **À valider**, sans devoir cliquer sur **Valider**. Elle figure aussi dans **Notes manuelles**, réservé aux notes ou justifications modifiées par l’enseignant. Le filtre **À valider** regroupe les réponses disposant d’une note actuelle mais pas encore validées. Après validation, elles quittent cette liste et apparaissent dans **Validées**. Une coche à côté de la note indique une correction confirmée. Les notes et justifications modifiées manuellement sont conservées. La validation ne fait aucun appel GPT ; elle confirme les résultats actuels et prend en compte les signalements relus par l’enseignant. Elle est disponible lorsque toutes les réponses sélectionnées disposent d’une note actuelle et que leurs lots sont vérifiés. Les réponses manquantes ou périmées doivent être corrigées auparavant. Les cartes s’ajustent à la hauteur de leur contenu.
5. Le crayon **Modifier**, souligné à droite de la note, permet de cocher les critères parfaitement validés et de modifier la justification, même sans clé ni connexion. À l’ouverture, le champ **Justification** est prérempli avec la **réponse attendue** de la question. L’enseignant peut adapter ce texte ; sa version est enregistrée avec la note. Les réponses attendues longues sont prises en charge, jusqu’à 30 000 caractères. Chaque critère coché rapporte toute sa pondération ; les autres rapportent zéro. La note est calculée automatiquement et ne peut pas être saisie librement. Les choix sont conservés avec la correction et restent modifiables. Annuler laisse la correction existante inchangée. La décision de l’enseignant peut différer de celle de GPT.
6. À droite de **Modifier**, l’icône d’agrandissement ouvre une fenêtre cadrée sur la zone de la question. Si la question a plusieurs zones, un menu permet de choisir le cadre à agrandir. Le bouton **−** révèle progressivement les alentours, jusqu’à afficher toute la page correspondante de la copie ; le bouton **+** rapproche la réponse et permet de l’agrandir davantage. L’orientation, le redressement et les ajustements de la copie sont respectés. Cet affichage ne modifie ni les zones ni les notes. Pour ajuster les cadres, ouvrir l’onglet **Copies**.
7. **Recorriger la sélection** relance la question sur les copies filtrées après confirmation, en excluant toutes les réponses évaluées manuellement. Le nombre annoncé compte uniquement les réponses qui seront envoyées. Chaque nouveau résultat GPT remplace le précédent et retire son ancienne validation : sa nouvelle note et son commentaire sont affichés comme lors d’une première correction, dans **À valider** et, en cas de signalement, **À vérifier**. Les évaluations manuelles restent dans **Notes manuelles** et **Validées**, avec leur note et leur justification. Lorsqu’un résultat GPT actuel existe déjà à côté d’une décision manuelle, **Utiliser cette correction GPT** permet de le retenir explicitement après confirmation.

Le modèle utilisé est celui des **questions** dans **Réglages GPT**. Chaque requête contient uniquement le PNG de la réponse après ajustement, l’énoncé, la réponse attendue, les points et les critères de cette question. Pour une question ayant plusieurs zones, ce PNG regroupe tous ses recadrages dans l’ordre de la liste, avec leur numéro et leur page et est utilisé pour les rapports de confusion. Dans Correction, les zones sont affichées côte à côte, de gauche à droite ; un défilement horizontal permet de parcourir la bande si elle dépasse la largeur disponible. Une seule note et un seul barème s’appliquent à l’ensemble. Les noms, la liste des étudiants, les noms de fichiers, les autres questions et le PDF complet ne sont pas ajoutés à la requête. Le contenu manuscrit est traité comme une donnée à évaluer, et non comme une instruction. Les sorties suivent un [schéma JSON structuré](https://developers.openai.com/api/docs/guides/structured-outputs) ; l’application vérifie aussi que chaque critère reçoit exactement zéro ou la totalité de sa pondération, la présence de tous les critères et l’égalité entre leur somme et la note. Les points partiels sont refusés même si le total respecte le maximum de la question. Un résultat incohérent est refusé pour cette copie, sans bloquer les suivantes.

Une modification confirmée de l’énoncé, de la réponse attendue ou du barème signale les notes GPT de cette question **À revoir**, jusqu’à leur nouvelle correction. Les brouillons ne changent pas les notes existantes. Les évaluations manuelles de la même réponse restent retenues avec leur note, leurs points et leur justification d’origine ; elles ne sont pas renvoyées à GPT. Un changement de recadrage concerne les résultats dont l’extrait a changé ; modifier les pages d’une copie nécessite de revoir ses notes. Les anciennes notes à revoir restent affichées jusqu’à leur remplacement par une correction actuelle. Modifier une autre question ou l’identité d’un étudiant ne périme pas ces notes. Les réglages de modèle peuvent être changés pour une nouvelle correction, sans effacer les résultats existants.

Les erreurs de connexion, de clé, de quota ou de délai arrêtent les nouveaux envois ; les appels déjà partis peuvent terminer et leurs résultats sont conservés. Chaque appel dispose de son propre délai maximal. En cas de limite de débit, diminuer **Corrections et analyses simultanées** puis relancer pour reprendre les réponses manquantes. Les notes, justifications, détails GPT et décisions de l’enseignant sont sauvegardés localement et inclus dans les exports JSON de l’examen ou du lot. L’onglet **Résultats et exports** permet d’exporter les notes en CSV.

Les corrections GPT réalisées avant l’introduction du tout ou rien sont conservées et marquées **À revoir**. Les anciennes décisions manuelles restent retenues, même sans détail par critère. Aucune note historique n’est arrondie ou transformée automatiquement. Relancer la correction GPT pour les résultats automatiques ou revoir les critères manuellement pour appliquer la nouvelle règle. Les anciennes sauvegardes restent importables et exportables.

## Propositions GPT

Ouvrir **Réglages GPT** pour renseigner une clé, le modèle des questions et le **Niveau de raisonnement pour la correction**. La clé peut aussi être chargée depuis `config.local.js`, conservé au même emplacement.

Le réglage **Corrections et analyses simultanées** accepte un entier de 1 à 20, avec **10 par défaut**. Il peut aussi être initialisé par `gradingConcurrency: 10` dans `config.local.js`. Une valeur invalide est ignorée. Le choix enregistré dans l’interface est conservé dans ce navigateur et prend priorité sur le fichier après rechargement. La valeur 1 permet de traiter les réponses une par une. Ce réglage concerne la correction des réponses, y compris **Toutes les questions restantes** et **Recorriger la sélection**, ainsi que les analyses individuelles des rapports de confusion.

Le niveau de raisonnement de la correction est `low` par défaut. Il peut être choisi dans l’interface ou défini par `gradingReasoningEffort` dans `config.local.js` :

```js
  gradingReasoningEffort: 'high',
```

Les choix proposés sont `none`, `minimal`, `low`, `medium`, `high`, `xhigh` et `max` ; les [niveaux acceptés dépendent du modèle](https://developers.openai.com/api/docs/guides/reasoning). Un niveau plus élevé peut augmenter la durée et le coût des corrections. Le choix enregistré dans l’interface est conservé dans ce navigateur et prend priorité sur `config.local.js` après rechargement. Sans choix enregistré, le fichier fournit la valeur initiale ; une valeur invalide est ignorée et le défaut `low` est utilisé. Ce réglage s’applique aux prochains appels de correction des réponses des étudiants ; les notes existantes sont conservées. Les propositions de réponse attendue et de barème gardent leur réglage de raisonnement actuel.

- **Proposer avec GPT**, à côté de la réponse attendue, utilise l'énoncé, les points et une image PNG regroupant toutes les zones de cette question sur la feuille réponse. Au moins une zone doit être définie. La réponse générée est insérée dans le champ **Réponse attendue** et sauvegardée en brouillon ; elle reste directement modifiable avant **Confirmer les modifications**.
- **Proposer avec GPT**, à côté du barème, utilise l'énoncé, la réponse attendue et les points.
- Le barème proposé est affiché pour relecture. **Utiliser cette proposition** remplace les critères du brouillon ; **Ignorer** conserve les valeurs existantes. **Confirmer les modifications** applique ensuite la configuration de la question.
- Toute modification du contexte invalide une proposition de barème qui n'a pas encore été appliquée.
- Les critères générés sont demandés comme des éléments distincts, notés chacun en tout ou rien, sans palier de points partiels.
- Un barème généré dont la somme ne correspond pas au total demandé est refusé.

Le modèle de questions est [gpt-5.4](https://developers.openai.com/api/docs/models/gpt-5.4) par défaut. Les réglages permettent de changer ce modèle sans modifier le code. Il doit accepter les images et les sorties JSON structurées de l’API Responses. L’attribution des identités utilise PaddleOCR local et ne dépend pas de ces réglages.

Le PDF complet, la zone d’identité, les noms de fichiers et les autres questions ne sont pas ajoutés à ces appels de préparation ; seul le recadrage de la question accompagne la génération de sa réponse attendue. Aucun appel n'est déclenché par l'ouverture, la saisie manuelle ou la sauvegarde. Les requêtes utilisent l'API Responses et `store: false` ; ce réglage ne garantit pas une rétention nulle chez OpenAI. Voir la [politique de conservation API](https://developers.openai.com/api/docs/guides/your-data).

## Résultats et export CSV

1. Ouvrir **Résultats et exports** pour consulter une ligne par copie : identité attribuée, notes de chaque question, total et état de complétude. Les notes GPT sont retenues automatiquement ; les décisions manuelles restent prioritaires. Les signalements du LLM restent visibles sans bloquer une note actuelle.
2. Une copie est **complète** lorsque son identité est attribuée, son lot vérifié et toutes ses questions corrigées dans le contexte actuel. Le total est calculé dès que le lot est vérifié et toutes ses notes actuelles disponibles, même si l’identité reste à attribuer. Une note absente ou périmée n’est jamais remplacée par zéro : sa cellule et le total incomplet restent vides dans l’export.
3. Cliquer sur un étudiant pour retrouver son attribution ; cliquer sur une note pour ouvrir la bonne question et la bonne copie dans **Correction**. Revenir aux résultats prend en compte les modifications.
4. Filtrer éventuellement par lot, état ou nom, puis **Exporter en CSV**, dans la zone **Exportation**. Tous les lots et toutes les copies sont exportés, quels que soient les filtres et la page du tableau. Une copie incomplète est exportée avec ses colonnes d’état ; elle n’est pas omise.

Le CSV contient : le lot et le numéro de copie ; le nom et le prénom attribués ; le nom et le prénom détectés dans la dernière lecture actuelle ; l’état de l’identité ; la note totale et le total possible ; pour chaque question, la note retenue, sa justification et son état ; les points à compléter et les signalements. Les noms et prénoms attribués sont toujours conservés dans le CSV, même si un changement de cadrage ou de liste d’étudiants rend l’attribution **À revoir**. Cet état reste signalé dans les colonnes d’identité et de complétude. En l’absence d’attribution enregistrée, les colonnes Nom et Prénom restent vides ; les noms détectés restent consultables séparément. Les anciennes notes et les anciennes justifications sont conservées dans la sauvegarde JSON, et ne sont pas exportées comme résultats actuels.

Format : UTF-8 avec BOM pour les accents, séparateur point-virgule, fins de ligne CRLF et décimales avec virgule. Les guillemets, points-virgules et commentaires multilignes sont conservés. Les textes pouvant être interprétés comme des formules de tableur sont préfixés par une apostrophe. Le CSV contient les résultats ; la sauvegarde JSON est nécessaire pour restaurer les PDF, les zones et l’historique des corrections.

Le tableau affiche le total juste après le nom de l’étudiant, avant les questions. Cliquer sur un titre de colonne trie toute la sélection par ordre croissant ; un second clic inverse le tri. Le tri **Étudiant** utilise uniquement le nom de famille. Les notes absentes restent à la fin.

Les statistiques au-dessus du tableau portent sur les notes totales disponibles dans la sélection, sur toutes les pages. Les notes absentes sont exclues ; un zéro reste une note. L’écart-type est celui de l’ensemble des notes (division par leur nombre). Les filtres du tableau ne limitent pas les exports.

## Statistiques par question

La dernière phase **Statistiques**, après **Résultats**, affiche toutes les questions avec leur titre, les points du barème et leur score moyen en pourcentage, arrondi à l’unité et accompagné d’une barre horizontale. Cliquer sur l’en-tête **Question** ou **Score moyen** trie le tableau par ordre croissant ; un second clic inverse le tri. Les questions sans note restent à la fin du tri par score.

Les calculs portent sur toutes les copies de tous les lots, indépendamment des filtres des résultats, de l’attribution des identités et de la pagination. Pour chaque question, le score moyen est la moyenne des rapports note / points possibles des corrections actuellement retenues. Les décisions manuelles sont prioritaires, puis les corrections GPT actuelles, validées ou non. Les réponses sans correction actuelle sont exclues et les zéros sont inclus. Sans note, le pourcentage reste indisponible. Les effectifs ne sont pas affichés sous les pourcentages.

Cliquer sur une ligne de question, ou activer son bouton au clavier, affiche l’énoncé puis les critères avec leurs points et la proportion de copies où chacun a reçu tous ses points, arrondie au pourcent. Ce taux est calculé sur les corrections dont le détail correspond au barème actuel. Les notes manuelles historiques sans détail, avec des points partiels ou liées à un ancien barème restent incluses dans le score moyen, avec leurs points possibles d’origine, mais sont exclues des taux par critère. Cette exclusion est indiquée dans le détail. Un critère à zéro point ne permet pas de distinguer une validation d’un refus dans les données enregistrées : son taux est donc indisponible. L’affichage de ces statistiques ne déclenche aucun appel réseau.

### Rapport de confusion

Dans le détail d’une question, **Générer le rapport de confusion** analyse les réponses sans note maximale, puis regroupe leurs erreurs en catégories. Aucun appel GPT n’est déclenché par l’ouverture de la question. Le modèle et le niveau de raisonnement proviennent des réglages GPT ; les analyses utilisent le réglage **Corrections et analyses simultanées**, de 1 à 20 appels en parallèle (10 par défaut). Le recadrage des images et les sauvegardes restent ordonnés ; chaque résultat est conservé dès sa réception. Une erreur arrête les nouveaux envois et laisse les appels déjà lancés terminer ; Arrêter ou Échap les annule tous.

Chaque analyse reçoit uniquement le recadrage de cette réponse, l’énoncé, la réponse attendue, le barème, la note et les critères retenus, ainsi que le commentaire actuel et un éventuel point d’attention. Les décisions de l’enseignant sont prioritaires. Le modèle décrit plusieurs erreurs distinctes si nécessaire, avec une phrase par erreur et un élément observable qui la justifie. Les réponses blanches, illisibles et les analyses incertaines sont présentées séparément des catégories pédagogiques. Les notes maximales ne déclenchent aucune analyse ni signalement d’exclusion, y compris les notes manuelles conservées avec un ancien contexte ; ces copies restent dans l’effectif corrigé. Les copies sans correction actuelle et les notes non maximales dont le contexte ou le détail ne correspond plus au barème sont écartées et décomptées explicitement. Ces dernières sont listées avec leur numéro de copie, leur note et le motif précis ; **Voir la correction** permet de les retrouver sans modifier leur note.

La génération suit une **boucle de découverte et de révision en un à trois tours**, selon l’effectif. Le plan mélange les lots et les notes, et répartit les réponses dans chaque groupe pour varier les premiers exemples. Les deux premiers lots contiennent au plus 15 réponses chacun ; le dernier traite toutes les réponses restantes. Chaque lot est analysé librement, sans fournir les catégories au lecteur des images. Le regroupement reçoit ensuite toutes les observations disponibles et, à partir du deuxième tour, les catégories précédentes : il peut en ajouter, fusionner ou scinder, puis reclasser toutes les erreurs déjà observées. Les analyses encore valables sont réutilisées.

Un **contrôle final distinct** vérifie la pertinence des catégories, les associations et les distinctions entre conclusion fausse, justification incorrecte et justification absente. Il peut demander la relecture indépendante de cinq réponses ambiguës au maximum. Seules ces images sont alors réanalysées, avec la même limite de concurrence ; le classement est consolidé avec les nouvelles observations et les remarques du contrôle. Une révision des catégories peut aussi être demandée sans relecture d’image. Les notes ne sont jamais modifiées par ce processus.

Le programme vérifie toutes les références et la couverture des observations, puis compte les **copies distinctes** par catégorie : une copie présentant plusieurs erreurs de la même catégorie ne compte qu’une fois. Les pourcentages principaux portent sur les réponses analysées sans note maximale, y compris les réponses blanches ou incertaines. La proportion parmi toutes les copies corrigées prises en compte est indiquée séparément dans le détail ; une copie peut relever de plusieurs catégories.

Le regroupement utilise des numéros courts pour les observations et les réponses ; les empreintes du cache restent locales et sont réassociées après réception. Cette étape dispose d’un délai distinct de **5 minutes par défaut**, configurable par `confusionSynthesisTimeoutMs` dans `config.local.js`. Les analyses individuelles conservent le délai `timeoutMs` utilisé pour la correction (120 secondes par défaut). En cas de dépassement, le message précise l’étape concernée ; les analyses enregistrées restent réutilisables.

La liste des catégories et les exemples sont présentés uniquement dans le PDF, sans liste dépliable sous le bouton de téléchargement. **Télécharger le PDF** compose localement un document A4 paginé avec le contexte, le barème, les catégories triées par fréquence, leurs descriptions et les véritables recadrages des réponses. Le PDF présente uniquement les catégories et groupes de réponses observés dans **au moins 5 % de toutes les copies corrigées prises en compte**, et arrondit les pourcentages à l’unité. Le seuil est appliqué aux effectifs avant arrondi : 7/141 est masqué, 7/140 est inclus. Le téléchargement ne rappelle pas GPT. Si toutes les réponses corrigées ont obtenu la note maximale, le rapport est produit sans appel GPT.

**Revoir les catégories** relance la boucle itérative, en réutilisant les analyses individuelles enregistrées et en réalisant seulement les éventuelles relectures ciblées demandées par le contrôle final. Il ne se limite plus à une synthèse unique. Les catégories précédentes du rapport ne sont pas imposées au premier lot de cette nouvelle boucle.

Chaque analyse terminée et chaque étape de la boucle sont sauvegardées. **Arrêter** ou Échap interrompt la génération ; **Reprendre l’affinement** retrouve le tour, le contrôle, la relecture ou la consolidation interrompus, y compris après fermeture et réouverture de l’application. Un échec de synthèse n’oblige pas à refaire les analyses individuelles ni les tours déjà enregistrés. La progression et les analyses sont incluses dans les sauvegardes JSON ; les anciens rapports restent importables. Une erreur de sauvegarde laisse les résultats en mémoire et propose **Réessayer la sauvegarde**. Sans stockage local, exporter une sauvegarde JSON avant de fermer.

Une modification de réponse, de cadrage, d’énoncé, de réponse attendue, de barème, de note ou de commentaire retenu rend le rapport périmé. **Actualiser le rapport** recalcule les seules analyses modifiées ou manquantes, puis la synthèse. Un changement d’identité ou de titre n’impose aucune nouvelle analyse. Les rapports et leur cache sont inclus dans la sauvegarde JSON et restaurés avec l’examen ; ils ne sont pas repris lors d’une duplication de sa configuration. Aucun nom d’étudiant, nom de fichier ou PDF complet n’est ajouté aux appels de rapport ; ceux-ci utilisent les mêmes requêtes structurées avec `store: false` que la correction.

## Export PDF annoté

Dans **Résultats et exports**, la section **Exportation** propose deux formats indépendants des filtres du tableau. **Exporter les copies annotées (1 seul PDF)** réunit tous les lots dans un seul fichier, dans l’ordre de leur importation, en conservant l’ordre des pages de chaque PDF source.

**Exporter les copies annotées (plusieurs PDF)** télécharge une archive ZIP contenant un dossier **copies** avec un PDF annoté par copie, et le fichier **Liste_envoi.xlsx** à la racine. Chaque PDF contient uniquement les pages de sa copie, dans l’ordre défini dans le découpage ; les pages ignorées ou non attribuées ne sont pas incluses. Son nom combine le nom, le prénom et un numéro de copie unique pour distinguer les homonymes et les copies de différents lots. Sans identité attribuée, le préfixe est `Sans_identite`.

Le classeur comporte un tableau avec les colonnes **Nom**, **Prénom**, **Email**, **FichierPDF**, **StatutEnvoi**, et une ligne par copie. Les noms et prénoms proviennent de l’attribution enregistrée, comme dans le CSV ; l’email provient de l’étudiant associé dans la liste importée, par son identifiant pour distinguer les homonymes. Une information absente reste vide. **FichierPDF** contient uniquement le nom du fichier avec l’extension `.pdf`, sans le dossier `copies/`. **StatutEnvoi** reste entièrement vide. Les valeurs sont enregistrées comme texte ; les en-têtes sont figés et le tableau peut être filtré dans Excel.

Chaque page originale est conservée à sa taille et complétée par une colonne à droite : nom attribué, note globale actuelle et, pour les questions de cette page, note, critères du barème avec leurs points et commentaire éventuel. Le libellé est **Note**, sans mention de son origine manuelle ou GPT et sans autre proposition de note. Les critères restent notés en tout ou rien. Une question ayant obtenu la note maximale n’affiche aucun commentaire, quelle que soit son origine. Sinon, seul le commentaire actuel retenu par l’enseignant est affiché lorsqu’il existe ; à défaut, le commentaire LLM actuel est affiché. Le libellé du commentaire est toujours **Commentaire**, sans indication de son origine. Les signalements GPT accompagnent uniquement un commentaire LLM affiché. L’en-tête ne contient ni le titre de l’examen, ni le nom du lot, ni le nombre de pages. Le nom et la note globale, précédée du libellé **Note**, sont répétés sur les pages de la copie. La colonne ajoutée ne contient ni titre « CORRECTION », ni numéro de copie, ni pied de page ou pagination, dans les deux formats d’export. Une question sans page disponible est signalée sur la première page de sa copie.

Le PDF unique comporte **exactement autant de pages que le PDF source** (ou la somme des pages de tous les lots). Les pages ignorées ou non attribuées lors du découpage sont conservées et signalées dans ce format. Les pages sont élargies ; des annotations longues peuvent aussi les allonger vers le bas pour conserver une police lisible, sans réduire la copie, couper le texte ou ajouter de page. Les textes excédant les dimensions maximales prises en charge sont refusés explicitement. Les caractères usuels français, grecs et mathématiques sont intégrés dans la police ; un caractère non pris en charge est signalé avant tout téléchargement.

Le fond de chaque bloc de question, commentaire compris, suit la note actuelle retenue : **vert** pour la note maximale, **orange** pour une note intermédiaire et **rouge** pour zéro. Le texte de la note utilise une teinte foncée de la même couleur pour rester lisible sur ce fond. Une question sans note actuelle conserve un fond neutre et un texte de note gris.

Une identité non attribuée ou périmée est signalée. Une note absente ou à revoir n’est pas transformée en zéro ; aucun ancien commentaire n’est présenté comme actuel. Le total reste incomplet lorsque toutes les notes actuelles ne sont pas disponibles ou que le lot reste à vérifier. Les signalements GPT ne nécessitent aucune validation supplémentaire.

Les deux exports s’exécutent entièrement dans le navigateur, sans appel GPT ni connexion, et ne modifient aucun PDF source. Une progression et un bouton d’annulation sont disponibles. L’empreinte des sources est contrôlée avant l’assemblage ; un PDF manquant ou altéré empêche l’export. Le PDF ou l’archive ZIP est limité à 512 Mo. Le PDF annoté sert à consulter ou partager les copies corrigées ; conserver aussi la sauvegarde JSON pour restaurer l’examen dans l’application.

## Conservation et sauvegardes

Chaque examen est indépendant. IndexedDB conserve ses métadonnées et ses PDF dans deux espaces séparés : saisir un énoncé ne réécrit pas les octets du PDF. La clé API n'est conservée ni dans la base ni dans les exports ; une clé saisie dans l'interface reste uniquement en mémoire. Les noms de modèles sont sauvegardés séparément.

Revenir au même fichier `index.html`, dans le même navigateur et le même profil, restaure les examens et le dernier examen ouvert. Si des données ne sont pas enregistrées ou si une correction est en cours, l’application demande au navigateur de prévenir avant une fermeture ou un rechargement.

L’icône de téléchargement de chaque carte dans **Mes examens** sauvegarde le gabarit, tous les PDF des lots, les zones, les groupes, leurs ajustements, la liste d’étudiants, les attributions, les notes et les justifications dans un JSON. Cette sauvegarde complète porte toujours sur tout l’examen, même si les résultats sont filtrés. Les sauvegardes sont limitées à 512 Mo. Chaque PDF importé reste limité à 80 Mo. **Importer une sauvegarde**, depuis Mes examens, crée un nouvel examen indépendant sans écraser un examen existant. Les identifiants des examens, questions, lots et copies sont renouvelés à l’import. Les ajustements et les notes des questions, ainsi que les rattachements des copies aux étudiants, sont remappés vers leurs nouveaux identifiants. Le format reste la version 3 ; les sauvegardes de la version 2 restent importables.


Si IndexedDB est refusé ou si une écriture de lot échoue (par exemple faute d’espace), l’application l’indique et conserve les données en mémoire : exporter chaque examen avant de fermer. Une nouvelle sauvegarde de lot réessaie aussi de conserver son PDF source si une première écriture a échoué. Exporter également avant de déplacer le dossier, d'effacer les données du navigateur ou de changer de profil. Éviter la navigation privée pour conserver les examens.

La suppression d’un examen, d’un lot ou d’une question demande confirmation. Supprimer un examen supprime aussi les PDF de ses lots. Les autres examens restent indépendants. Une sauvegarde JSON permet de retrouver un examen supprimé.

## Vérifications

Tests navigateur dans Chrome, en ouverture directe `file://`, avec des profils temporaires distincts du profil personnel :

- création, renommage et indépendance de plusieurs examens ;
- duplication de la configuration seule depuis les cartes, sans copies, liste étudiante, attributions ou corrections ;
- export JSON complet depuis les cartes et suppression confirmée, annulée ou échouée sans perte des autres examens ;
- plusieurs zones d’une même question sur une page ou plusieurs pages, recadrages regroupés, agrandissement par zone et restauration des ajustements ;
- configuration des questions et validation des points, y compris décimaux ;
- réponses attendues GPT simulées avec transmission du recadrage exact et insertion automatique, barèmes soumis à validation, erreurs, annulation et délai ;
- fermeture complète et relance du navigateur, sauvegarde/export/import et absence de clé dans les données ;
- remplacement de PDF, suppressions confirmées, fichiers invalides et fonctionnement hors connexion ;
- fonctionnement en mémoire si IndexedDB est indisponible ;
- affichage sur ordinateur et écran de 390 pixels ;
- imports successifs, découpages incomplets, doublons et pages ignorées ;
- ajustements isolés par page et comparaison des recadrages pixel par pixel ;
- export/restauration de tous les lots, remappage des cadres et suppression des sources associées ;
- migration depuis la base de l’étape 2 et gestion d’une écriture de lot refusée ;
- CSV avec et sans en-tête, accents, encodages, homonymes et doublons ;
- reconnaissance simulée des identités, validation, modification et suivi après changement du recadrage ;
- identification uniquement sur clic, relance après un CSV ajouté ou remplacé, conservation des attributions manuelles et reprise après un échec de relecture ;
- lot non validé : nombre réel de copies en attente, explication du blocage et accès à la validation ; cas de 51 copies sans questions ni liste d’étudiants ;
- comparaison du PNG affiché et envoyé, reprise des lectures après arrêt, quota ou délai dépassé ;
- correction indépendante des questions, notation tout ou rien par critère et refus des points partiels ;
- corrections simultanées : limite de concurrence, arrivée des résultats dans le désordre, sauvegarde sur plusieurs questions et lots, arrêt de tous les appels et reprise après quota ou délai ;
- niveau de raisonnement de correction : défaut, configuration locale, annulation, priorité du choix enregistré après fermeture et rechargement, affichage mobile et valeur transmise à l’API ;
- prise en compte immédiate des corrections GPT, filtre par note et tri croissant avant pagination ;
- correction manuelle par cases à cocher, justification préremplie avec la réponse attendue et modifiable, total calculé et ancienne notation conservée comme résultat à revoir ;
- erreurs de notation, interruption/reprise et conservation des notes dans les sauvegardes ;
- résultats et CSV sur 28 copies et deux lots : totaux, notes manuelles, notes périmées, accents et commentaires multilignes ;
- statistiques par question et critère sur tous les lots, pourcentages entiers sans effectifs, énoncé dans le détail, tri des titres et pourcentages, détail au clic et au clavier, mise à jour après correction et restauration de la phase ;
- restauration JSON avec CSV identique, vérification des PDF enregistrés, détection d’un PDF altéré et protection avant fermeture en cas d’écriture échouée.
- export PDF de tous les lots, annotations associées aux bonnes pages, conservation des originaux et des pages ignorées, cas de notes manuelles ou périmées, barèmes longs, rotations et annulation.
- export ZIP depuis le bouton, un PDF par copie, ordre des pages du découpage, tableau Excel avec les cinq colonnes attendues, correspondance exacte des fichiers, homonymes, emails absents et annulation.

Les tests utilisent une configuration fictive, même si `config.local.js` contient une clé. Les appels GPT sont simulés pour éviter tout envoi de copie et tout appel facturé. Les comptes rendus sont dans `tests/artifacts/exams-verification.json` et `tests/artifacts/batches-verification.json`. Les tests des lots bloquent et comptent tous les accès HTTP ; aucun n’est attendu. Le compte rendu `tests/artifacts/alignment-verification.json` vérifie aussi le défaut de cadrage sur les quatre zones d’identité d’exemple, une transformation synthétique connue, les refus de correspondance incertaine et la conservation des retouches. Il vérifie également les repères imprimés au milieu et en bas de la page, le cas d’une identité déjà retouchée qui bloquait auparavant le recalage de Q4, et l’accord entre cadre et recadrage après défilement et zoom. Des comparatifs sont disponibles dans `tests/artifacts/alignment-comparison.png` et `tests/artifacts/alignment-bottom-comparison.png`. Le compte rendu `tests/artifacts/identities-verification.json` couvre l’attribution avec une lecture PaddleOCR réelle puis des résultats locaux simulés, sans aucun accès HTTP ; le test `tests/paddle.cjs` vérifie séparément le moteur embarqué, sa reprise après arrêt et le rapprochement avec une liste. Le compte rendu `tests/artifacts/grading-verification.json` couvre la correction par question avec des réponses simulées, sans évaluer la qualité pédagogique réelle du modèle. Le compte rendu `tests/artifacts/results-verification.json` couvre les exports CSV, la fermeture complète du navigateur, la restauration, les écritures échouées et les statistiques des notes, sans accès HTTP.

Pour relancer les tests avec Node.js, Playwright et Chrome installés (Python 3 est aussi utilisé pour vérifier le ZIP et le classeur Excel) :

`tests/artifacts/paddle-verification.json` couvre l’inférence réelle depuis `file://`,
le rapprochement local, les lectures incertaines, l’arrêt du Worker et sa reprise,
avec tous les accès HTTP(S) bloqués. Le test d’attribution lit aussi un extrait
manuscrit d’exemple sans clé API et vérifie l’absence de repli GPT sur erreur.
Ces contrôles de fonctionnement ne mesurent pas la précision sur une classe entière.

```sh
node tests/exams.cjs
node tests/response-zones.cjs
node tests/zone-drag.cjs
node tests/question-confirmation.cjs
node tests/exam-duplication.cjs
node tests/batches.cjs
node tests/identities.cjs
node tests/identity-validation.cjs
node tests/paddle.cjs
node tests/grading.cjs
node tests/grading-concurrency.cjs
node tests/grading-rerun.cjs
node tests/results.cjs
node tests/results-statistics.cjs
node tests/results-sorting.cjs
node tests/question-statistics.cjs
node tests/confusion-core.cjs
node tests/confusion-api.cjs
node tests/confusion-concurrency.cjs
node tests/confusion-iteration.cjs
node tests/confusion-reports.cjs
node tests/pdf-export.cjs
node tests/alignment.cjs
# Si Playwright n'est pas installé dans ce dossier :
PLAYWRIGHT_MODULE=/chemin/vers/playwright node tests/exams.cjs
```

## Organisation

```text
index.html                 Liste et éditeur des examens
styles.css                 Styles de l'application
app.js                     Examens, questions, zones et interactions
exam-store.js              IndexedDB, PDF séparés et lots
exam-api.js                Génération GPT et validation des propositions
batches-core.js            Découpage, géométrie et validation des lots
page-alignment.js          Recalage local des repères imprimés du gabarit
batches.js                 Import, vérification, prévisualisation et ajustements
identity-core.js           CSV, rapprochement local et suivi des identités
identity-ocr.js            Reconnaissance PaddleOCR locale, sans réseau ni clé
identities.js              Reconnaissance locale et attribution manuelle
grading-core.js            Contexte, suivi des notes et validation des scores
grading-api.js             Correction GPT du seul extrait et contexte de question
grading.js                 Correction par question et révision des notes
results-core.js            Totaux, statistiques, complétude et CSV local
results.js                 Tableau des résultats, filtres et exports
statistics.js              Statistiques par question et critères déroulants
confusion-core.js          Cache, validation des observations et fréquences locales
confusion-api.js           Analyse GPT des réponses et regroupement des erreurs
confusion-reports.js       Génération à la demande, reprise et commandes des rapports
confusion-pdf.js           Rapport PDF local avec exemples de réponses anonymes
pdf-export.js              PDF originaux avec colonne de notes et barèmes locale
copies-export.js           Archive ZIP des PDF individuels et Liste_envoi.xlsx
config.local.js            Configuration locale personnelle (clé, modèle, raisonnement)
config.example.js          Modèle de configuration sans clé à versionner
vendor/                    Moteurs PDF, polices locales et licences
exemple/                   Fichiers fournis
```

PDF.js est toujours chargé en scripts classiques avec son moteur sur le thread principal, sans Worker distant ni CDN. Voir `vendor/README.md` pour sa licence et les limites des formats PDF validés. Chrome est le navigateur testé ; les autres navigateurs restent à vérifier.
