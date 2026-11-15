// Whitelist des actions emusks exposees via /v1/call.
// "read"  = recuperation de donnees (radar, sante, DMs, inbox...).
// "write" = actions de participation (module 4 a 9 du plan).
// Toute action absente de cette liste -> 403, sans exception.
// Les verbes transactionnels sensibles (logout, deactivate, password, proxy...)
// ne doivent jamais y figurer.

export const ALLOWED = new Map([
  // --- Lecture : radar et revue ---
  ["search.tweets", "read"],
  ["search.users", "read"],
  ["search.latest", "read"],
  ["search.media", "read"],
  ["search.typeahead", "read"],
  ["tweets.get", "read"],
  ["tweets.getMany", "read"],
  ["tweets.detail", "read"],
  ["tweets.likers", "read"],
  ["tweets.retweeters", "read"],
  ["users.get", "read"],
  ["users.getByUsername", "read"],
  ["users.getMany", "read"],
  ["users.getManyByUsername", "read"],
  ["users.followers", "read"],
  ["users.following", "read"],
  ["users.about", "read"],
  ["users.tweets", "read"],
  ["timelines.home", "read"],
  ["timelines.homeLatest", "read"],
  // Lists X : la List des comptes qui retweetent les jeux concours,
  // scannee par le radar (plan §6 module 2). Lecture seule — la
  // reponse est l'enveloppe graphql brute, la normalization se fait
  // cote MyX (TwitterAutomationService::listTweetsFromResponse).
  ["lists.timeline", "read"],
  ["trends.available", "read"],
  ["trends.explore", "read"],
  ["notifications.timeline", "read"],
  ["notifications.badge", "read"],
  ["notifications.devicePosts", "read"],
  ["account.viewer", "read"],
  ["account.rateLimitStatus", "read"],
  ["account.settings", "read"],
  ["account.badgeCounts", "read"],
  // Rapport d'eligibilite X (« under the hood ») : signaux faibles
  // avant un ban, agreges au snapshot de sante.
  ["account.underTheHood", "read"],
  // Delegations (act-as) : audit d'isolation multi-comptes. Lecture
  // seule — `setActingAs` n'est PAS expose (une session ne doit jamais
  // agir pour un autre compte).
  ["delegates.accounts", "read"],
  ["delegates.members", "read"],
  // Syndication publique : verifier qu'un concours n'a pas ete supprime
  // sans consommer de budget de compte.
  ["syndication.getTweet", "read"],
  // Concours en communaute, y compris sans adhesion (timeline publique).
  ["communities.publicTimeline", "read"],

  // --- Lecture : DMs / XChat ---
  ["dms.inbox", "read"],
  ["dms.conversation", "read"],
  ["dms.search", "read"],
  ["xchat.profile", "read"],
  ["xchat.conversations", "read"],
  ["xchat.inbox", "read"],
  ["xchat.requests", "read"],
  ["xchat.canMessage", "read"],
  ["xchat.publicKey", "read"],
  ["xchat.publicKeys", "read"],
  ["xchat.isOnXChat", "read"],
  ["xchat.permissions", "read"],
  ["xchat.read", "read"],
  ["xchat.events", "read"],
  ["xchat.fingerprint", "read"],
  ["xchat.media", "read"],

  // --- Ecriture : moteur de participation ---
  ["tweets.create", "write"],
  ["tweets.createThread", "write"],
  // Reponse longue (>280) : note tweet, Premium requis.
  ["tweets.createNote", "write"],
  ["tweets.remove", "write"],
  ["tweets.like", "write"],
  ["tweets.unlike", "write"],
  ["tweets.retweet", "write"],
  ["tweets.unretweet", "write"],
  // Participation a un sondage (concours « vote pour … »).
  ["tweets.vote", "write"],
  ["users.follow", "write"],
  ["users.unfollow", "write"],

  // --- Ecriture : DMs / XChat ---
  ["dms.send", "write"],
  ["dms.markRead", "write"],
  ["dms.accept", "write"],
  ["xchat.message", "write"],
  ["xchat.markRead", "write"],
  ["xchat.acceptRequest", "write"],
  ["xchat.declineRequest", "write"],
  ["xchat.react", "write"],

  // --- Ecriture : editeur de profil (module 9) + medias de participation ---
  ["users.updateProfile", "write"],
  ["users.updateProfileImage", "write"],
  ["users.updateProfileBanner", "write"],
  ["users.removeProfileBanner", "write"],
  // Parametres du compte (bascule de langue vers le francais depuis MyX).
  ["account.updateSettings", "write"],
  ["media.create", "write"],
  ["media.createMetadata", "write"],
]);

export function lookup(domain, method) {
  return ALLOWED.get(`${domain}.${method}`) || null;
}

export function isWrite(domain, method) {
  return lookup(domain, method) === "write";
}
