
  import {
    computeComponentUsage as countComponentUsage,
    componentRemaining as remainingStock,
    findBlockingComponent,
  } from './catalogue-stock.mjs';

  import { pickupAllowed } from './supabase/functions/_shared/pickup-deadline.mjs';
  import {
    familyKitIds, packLinePrice, packQuantities, packRentalDays, packStartingPrice,
  } from './supabase/functions/_shared/family-pack.mjs';

  var familyPack = new URLSearchParams(location.search).get("familyPack") === "1";
  const currency = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

  function familyDays() {
    const start = document.getElementById("date-retrait").value;
    const end = document.getElementById("date-retour").value;
    const slot = document.getElementById("slot-retrait").value;
    return start && end ? packRentalDays(start, end, slot) : 1;
  }

  function familyPriceText(kits = 2) {
    const days = familyDays();
    return currency.format(packStartingPrice(days, kits)) + " pour " + days + (days === 1 ? " jour" : " jours");
  }

  var catalogue = { components: [], groups: [] };
  var cart = {}; // clé = cartKey(productId, sizes) -> qty

  function findComponent(id){
    return catalogue.components.filter(function (c) { return c.id === id; })[0] || null;
  }
  function findProduct(id){
    for (var g = 0; g < catalogue.groups.length; g++){
      for (var i = 0; i < catalogue.groups[g].items.length; i++){
        if (catalogue.groups[g].items[i].id === id) return catalogue.groups[g].items[i];
      }
    }
    return null;
  }

  function cartKey(productId, sizes){ return productId + "::" + JSON.stringify(sizes || {}); }
  function parseCartKey(key){
    var idx = key.indexOf("::");
    return { productId: key.slice(0, idx), sizes: JSON.parse(key.slice(idx + 2)) };
  }

  function computeComponentUsage(){
    var lines = Object.keys(cart).map(function (key) {
      var parsed = parseCartKey(key);
      return { id: parsed.productId, sizes: parsed.sizes, qty: cart[key] };
    });
    return countComponentUsage(lines, findProduct);
  }

  function componentRemaining(componentId, size, usage){
    return remainingStock(findComponent(componentId), size, usage);
  }

  function canAdd(item, sizes, delta, usage){
    return findBlockingComponent(item, sizes, delta, usage, findComponent);
  }

  function componentLabel(componentId, size){
    var comp = findComponent(componentId);
    var name = comp ? comp.name : componentId;
    return size ? name + " (" + size + ")" : name;
  }

  function contactMailto(label){
    var subject = encodeURIComponent("Disponibilité — " + label);
    var body = encodeURIComponent("Bonjour Maloé Location,\n\nJe souhaiterais louer \"" + label + "\" mais le stock affiché sur le site est complet. Avez-vous de la disponibilité ?\n\nMerci !");
    return "mailto:contact@kitlagon.re?subject=" + subject + "&body=" + body;
  }

  function productTotalQty(productId){
    var t = 0;
    Object.keys(cart).forEach(function (key) {
      if (parseCartKey(key).productId === productId) t += cart[key];
    });
    return t;
  }

  function toMinutes(hhmm){
    var p = hhmm.split(":");
    return parseInt(p[0], 10) * 60 + parseInt(p[1], 10);
  }
  function fromMinutes(mins){
    var h = Math.floor(mins / 60), m = mins % 60;
    return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
  }
  var DAY_NAMES_FR_SLOTS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  function dayNameFor(dateStr){
    var d = new Date(dateStr + "T12:00");
    return DAY_NAMES_FR_SLOTS[d.getDay()];
  }
  function generateSlotsForDate(timeSlots, dateStr){
    var slots = [];
    var interval = (timeSlots && timeSlots.interval) || 15;
    var byDay = (timeSlots && timeSlots.byDay) || {};
    var overrides = (timeSlots && timeSlots.dateOverrides) || {};
    var windows = overrides.hasOwnProperty(dateStr) ? overrides[dateStr] : (byDay[dayNameFor(dateStr)] || []);
    windows.forEach(function (w) {
      var cur = toMinutes(w.start);
      var end = toMinutes(w.end);
      while (cur < end){
        slots.push(fromMinutes(cur));
        cur += interval;
      }
      // L'heure de fermeture à 18 h est aussi un créneau autorisé.
      if (end === 18 * 60 && slots.indexOf("18:00") === -1) slots.push("18:00");
    });
    return slots;
  }
  function isSlotTaken(date, time){
    return (catalogue.takenSlots || []).some(function (t) { return t.date === date && t.time === time; });
  }
  function availableSlotsFor(date, afterTime, isPickup = false){
    if (!date) return [];
    var slots = generateSlotsForDate(catalogue.timeSlots || {}, date).filter(function (t) { return !isSlotTaken(date, t); });
    if (afterTime) slots = slots.filter(function (t) { return t > afterTime; });
    // Ne jamais proposer un retrait avant le délai de préparation.
    // Le filtre ne s’applique pas aux créneaux de retour.
    if (isPickup) slots = slots.filter(function (t) { return pickupAllowed(date, t); });
    return slots;
  }

  function getDays(){
    var retraitVal = document.getElementById("date-retrait").value;
    var retourVal = document.getElementById("date-retour").value;
    if (!retraitVal || !retourVal) return null;
    var retrait = new Date(retraitVal);
    var retour = new Date(retourVal);
    var diffDays = Math.round((retour - retrait) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) return null;

    var retraitSlot = document.getElementById("slot-retrait").value;
    var retourSlot = document.getElementById("slot-retour").value;
    // Retrait la veille à partir de 17h30 : première journée offerte.
        if (diffDays >= 1 && retraitSlot && toMinutes(retraitSlot) >= 17 * 60 + 30) {
          return diffDays;
        }
    return diffDays + 1;
  }

  function getTierIndex(days){
    if (days === null) return null;
    if (days <= 2) return 0;
    if (days <= 5) return 1;
    return 2;
  }

  function lineTotal(id, qty, unitPrice, mult){
    return Math.round(unitPrice * mult * qty * 100) / 100;
  }

  function updateDatesHint(days){
    var hint = document.getElementById("dates-hint");
    if (days === null){
      hint.textContent = "Choisissez vos deux dates pour voir le tarif exact de chaque kit.";
    } else {
      hint.textContent = "Séjour de " + days + " jour" + (days > 1 ? "s" : "") + " — tarifs recalculés ci-dessous.";
    }
  }

  function renderCatalogue(){
    var days = getDays();
    var tierIndex = getTierIndex(days);
    updateDatesHint(days);
    document.querySelector('[data-family-price]').textContent = familyPriceText();
    var usage = computeComponentUsage();

    var root = document.getElementById("catalogue-groups");
    var html = "";
    var bookingQuery = bookingParams().toString();
    for (const link of document.querySelectorAll("a[data-booking-navigation], a[href=\"/produits/pack-famille-plage-lagon/\"]")) {
      const url = new URL(link.href); url.search = bookingQuery; link.href = url.pathname + url.search + url.hash;
      link.dataset.bookingNavigation = "";
    }
    if (document.body.dataset.familyPage === "1") return;
    for (var g = 0; g < catalogue.groups.length; g++){
      var group = catalogue.groups[g];
      html += '<div class="cat-group"><div class="cat-group-title">' + group.group +
        ' <span style="font-family:\'Work Sans\',sans-serif;font-size:0.78rem;color:var(--ink-soft);font-weight:400;">— ' + group.note + '</span></div><div class="product-grid">';
      if (group.items.some(item => item.id === "parasol")) {
        html += '<article class="product-card family-catalogue-card">' +
          '<a class="product-detail-link" href="/produits/pack-famille-plage-lagon/' + (bookingQuery ? '?' + bookingQuery.replace(/&/g, '&amp;') : '') + '" aria-label="Voir la fiche du Pack Famille Plage et Lagon"><img class="product-image" src="/images/kits/parasol.jpg" alt="Pack Famille Plage et Lagon"></a>' +
          '<h3 class="product-name"><a href="/produits/pack-famille-plage-lagon/' + (bookingQuery ? '?' + bookingQuery.replace(/&/g, '&amp;') : '') + '" style="color:inherit">Pack Famille Plage &amp; Lagon</a></h3>' +
          '<p class="product-desc">Parasol, glacière et 2 kits snorkeling au choix.</p>' +
          '<strong>' + familyPriceText() + '</strong>' +
          '<p>−10 % aussi sur tous les kits ajoutés au pack.</p>' +
          '<button type="button" class="btn btn-primary" data-choose-family>Choisir mes kits</button></article>';
      }
      for (var i = 0; i < group.items.length; i++){
        var item = group.items[i];
        var totalQtyForItem = productTotalQty(item.id);
        var priceBlock;
        if (tierIndex === null){
          priceBlock = '<span class="from">à partir de</span><span class="amount">' + (item.pricesTotal ? item.pricesTotal[0] : item.prices[2]) + ' €</span><span class="unit">/jour</span>';
        } else {
          var unitPrice = item.pricesTotal ? (item.pricesTotal[Math.min(days,7)-1] + Math.max(0,days-7)*(item.id === 'cam360' ? 14 : 15)) / days : item.prices[tierIndex];
          var total = item.pricesTotal ? (item.pricesTotal[Math.min(days,7)-1] + Math.max(0,days-7)*(item.id === 'cam360' ? 14 : 15)) * (totalQtyForItem || 1) : lineTotal(item.id, totalQtyForItem || 1, unitPrice, days);
          priceBlock = '<span class="from">pour ' + days + ' jour' + (days > 1 ? "s" : "") + '</span><span class="amount">' + total + ' €</span>' +
            '<div class="total-line">soit ' + unitPrice + ' € par jour</div>';
        }
        var comingSoon = ["cam360", "pmt-cam", "easy-cam"].indexOf(item.id) !== -1;
        var productName = item.name.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        var productImage = comingSoon
          ? '<div class="product-image camera-coming-soon" role="img" aria-label="Nouveauté à venir !"><span>Nouveauté à venir !</span></div>'
          : '<img class="product-image" src="/images/kits/' + item.id + '.jpg?v=' + (catalogue.photoVersion || 1) + '" alt="' + productName + '">';
        var hasProductPage = typeof item.pageSlug === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.pageSlug);
        var productVisual = hasProductPage
          ? '<a class="product-detail-link" href="/produits/' + item.pageSlug + '/' +
            (bookingQuery ? '?' + bookingQuery.replace(/&/g, '&amp;') : '') + '" aria-label="Voir la fiche : ' +
            productName + '">' + productImage + '</a>'
          : productImage;
        html += '<div class="product-card" id="produit-' + item.id + '" data-product="' + item.id + '">' +
          productVisual +
          '<div class="product-name">' + item.name + '</div>' +
          '<p class="product-desc">' + item.desc + '</p>' +
          '<div class="product-price">' + priceBlock + '</div>';

        var sizedComponents = (item.components || []).filter(function (c) { return c.needsSize; });
        if (comingSoon) {
          html += '<div class="camera-coming-soon-note">Disponible prochainement à la location</div>';
        } else

        if (sizedComponents.length === 0){
          var inCartQty = cart[cartKey(item.id, {})] || 0;
          var blockedSimple = canAdd(item, {}, 1, usage);
          html += '<div class="qty-row"><button type="button" class="add-btn" data-action="inc" data-product="' + item.id + '" data-sizes="{}"' + (blockedSimple ? ' disabled' : '') + '>Ajouter au panier</button></div>';
          if (blockedSimple){
            html += '<div class="product-caution" style="color:var(--coral);">Stock complet (' + componentLabel(blockedSimple.componentId, blockedSimple.size) + ') — <a href="' + contactMailto(item.name) + '">nous contacter</a></div>';
          }
          if (inCartQty > 0){
            html += '<div class="size-cart-lines"><div class="size-cart-line">' +
              '<span>' + inCartQty + ' dans le panier</span>' +
              '<div class="qty-control">' +
                '<button type="button" data-action="dec" data-product="' + item.id + '" data-sizes="{}">−</button>' +
                '<span>' + inCartQty + '</span>' +
                '<button type="button" data-action="inc" data-product="' + item.id + '" data-sizes="{}"' + (blockedSimple ? ' disabled' : '') + '>+</button>' +
              '</div></div></div>';
          }
        } else {
          html += '<div class="size-picker" data-product="' + item.id + '">';
          sizedComponents.forEach(function (req) {
            var comp = findComponent(req.id);
            html += '<div class="size-select-row"><label>' + comp.name + '</label><select class="size-select" data-component="' + req.id + '">';
            comp.sizes.forEach(function (size) {
              var remaining = componentRemaining(req.id, size, usage);
              var suffix = remaining === Infinity ? "" : " (" + Math.max(remaining, 0) + " dispo)";
              html += '<option value="' + size + '">' + size + suffix + '</option>';
            });
            html += '</select></div>';
          });
          html += '<div class="qty-row"><button type="button" class="add-btn size-add-btn" data-product="' + item.id + '">Ajouter au panier</button></div>' +
            '<div class="size-picker-msg" data-product="' + item.id + '"></div>';

          var existingLines = Object.keys(cart)
            .map(parseCartKey)
            .filter(function (p) { return p.productId === item.id; });
          if (existingLines.length){
            html += '<div class="size-cart-lines">';
            existingLines.forEach(function (p) {
              var key = cartKey(p.productId, p.sizes);
              var qty = cart[key];
              var labels = sizedComponents.map(function (req) { return componentLabel(req.id, p.sizes[req.id]); }).join(" · ");
              html += '<div class="size-cart-line">' +
                '<span>' + labels + ' — ' + qty + '×</span>' +
                '<div class="qty-control">' +
                  '<button type="button" data-action="dec" data-product="' + item.id + '" data-sizes=\'' + JSON.stringify(p.sizes) + '\'>−</button>' +
                  '<span>' + qty + '</span>' +
                  '<button type="button" data-action="inc" data-product="' + item.id + '" data-sizes=\'' + JSON.stringify(p.sizes) + '\'>+</button>' +
                '</div>' +
              '</div>';
            });
            html += '</div>';
          }
          html += '</div>';
        }

        html += '</div>';
      }
      html += '</div></div>';
    }
    root.innerHTML = html;
  }

  function changeQty(productId, sizes, delta){
    var item = findProduct(productId);
    if (!item || ["cam360", "pmt-cam", "easy-cam"].indexOf(productId) !== -1) return;
    var usage = computeComponentUsage();
    if (delta > 0){
      var blocked = canAdd(item, sizes, delta, usage);
      if (blocked) return;
    }
    var key = cartKey(productId, sizes);
    var current = cart[key] || 0;
    var next = Math.max(0, current + delta);
    if (next === 0) delete cart[key]; else cart[key] = next;
    renderCatalogue();
    renderCartBar();
  }

  document.getElementById("catalogue-groups").addEventListener("click", function (e) {
    var stepBtn = e.target.closest("[data-action]");
    if (stepBtn && !stepBtn.disabled){
      var productId = stepBtn.getAttribute("data-product");
      var sizes = JSON.parse(stepBtn.getAttribute("data-sizes") || "{}");
      var action = stepBtn.getAttribute("data-action");
      changeQty(productId, sizes, action === "inc" ? 1 : -1);
      return;
    }
    var addBtn = e.target.closest(".size-add-btn");
    if (addBtn){
      var pid = addBtn.getAttribute("data-product");
      var item = findProduct(pid);
      var picker = document.querySelector('.size-picker[data-product="' + pid + '"]');
      var sizesObj = {};
      picker.querySelectorAll(".size-select").forEach(function (sel) {
        sizesObj[sel.getAttribute("data-component")] = sel.value;
      });
      var usage = computeComponentUsage();
      var blocked = canAdd(item, sizesObj, 1, usage);
      var msgEl = document.querySelector('.size-picker-msg[data-product="' + pid + '"]');
      if (blocked){
        msgEl.innerHTML = 'Stock complet (' + componentLabel(blocked.componentId, blocked.size) + ') — <a href="' + contactMailto(item.name) + '">nous contacter</a>';
      } else {
        changeQty(pid, sizesObj, 1);
      }
    }
  });

  function cartTotal(){
    var days = getDays();
    var tierIndex = getTierIndex(days);
    var total = 0;
    var count = 0;
    var keys = Object.keys(cart);
    const packQty = packQuantities(keys.map(key => ({ id: parseCartKey(key).productId, qty: cart[key] })), familyPack);
    const packDays = familyDays();
    for (var k = 0; k < keys.length; k++){
      var parsed = parseCartKey(keys[k]);
      var item = findProduct(parsed.productId);
      if (!item) continue;
      var qty = cart[keys[k]];
      count += qty;
      var unit = tierIndex === null ? (item.pricesTotal ? item.pricesTotal[0] : item.prices[2]) :
        (item.pricesTotal ? (item.pricesTotal[Math.min(days,7)-1] + Math.max(0,days-7)*(item.id === 'cam360' ? 14 : 15)) / days : item.prices[tierIndex]);
      var mult = tierIndex === null ? 1 : days;
      total += packLinePrice(item.id, qty, packQty[k], packDays, unit * mult);
    }
    return { count: count, total: Math.round(total * 100) / 100, hasDays: tierIndex !== null };
  }

  function renderCartBar(){
    var bar = document.getElementById("cart-bar");
    var t = cartTotal();
    var navBadge = document.getElementById("nav-badge");

    if (t.count > 0){
      navBadge.style.display = "flex";
      navBadge.textContent = t.count;
      bar.style.display = "flex";
      document.getElementById("cart-bar-count").textContent = t.count;
      document.getElementById("cart-bar-total").textContent = t.hasDays ? ("total " + t.total + " €") : ("dès " + t.total + " €/j");
    } else {
      navBadge.style.display = "none";
      bar.style.display = "none";
    }
  }

  function bookingParams(){
    var keys = Object.keys(cart).filter(function(key){ return ["cam360", "pmt-cam", "easy-cam"].indexOf(parseCartKey(key).productId) === -1; });
    var lines = keys.map(function (key) {
      var parsed = parseCartKey(key);
      return { id: parsed.productId, sizes: parsed.sizes, qty: cart[key] };
    });
    var retrait = document.getElementById("date-retrait").value;
    var retour = document.getElementById("date-retour").value;
    var params = new URLSearchParams();
    if (lines.length) params.set("cart", JSON.stringify(lines));
    if (familyPack) params.set("familyPack", "1");
    if (retrait) params.set("retrait", retrait);
    if (retour) params.set("retour", retour);
    if (selectedSlotRetrait) params.set("slotRetrait", selectedSlotRetrait);
    if (selectedSlotRetour) params.set("slotRetour", selectedSlotRetour);
    return params;
  }

  const familyDialog = document.getElementById('family-pack');
  const familyForm = document.getElementById('family-form');
  const familyKits = document.getElementById('family-kits');
  const familyStatus = document.getElementById('family-status');
  const familySubmit = document.getElementById('family-submit');
  const familyDates = document.getElementById('family-dates');
  const addKitButton = document.getElementById('family-add-kit');
  let familyStock = null;
  let familyRequest = 0;

  function updateFamilyConfigurationPrice() {
    document.getElementById('family-configuration-price').textContent =
      familyPriceText(familyKits.childElementCount);
  }

  function appendFamilyKit(removable) {
    const fields = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = removable ? 'Kit supplémentaire' : 'Kit ' + (familyKits.childElementCount + 1);
    const kind = document.createElement('select');
    kind.setAttribute('aria-label', 'Formule – ' + legend.textContent);
    kind.append(new Option('Palmes + masque et tuba', 'pmt'), new Option('Palmes + Easybreath', 'palme-easy'));
    const sizeFields = document.createElement('div');
    sizeFields.className = 'family-size-fields';
    function updateSizes() {
      sizeFields.replaceChildren();
      const product = findProduct(kind.value);
      for (const requirement of product.components.filter(component => component.needsSize)) {
        const component = findComponent(requirement.id);
        const label = document.createElement('label');
        label.append(component.name);
        const select = document.createElement('select');
        select.dataset.component = requirement.id;
        select.required = true;
        select.append(new Option('Choisir une taille', ''));
        for (const size of component.sizes) select.append(new Option(size, size));
        label.append(select);
        sizeFields.append(label);
      }
    }
    kind.dataset.kit = '';
    kind.addEventListener('change', updateSizes);
    fields.append(legend, kind, sizeFields);
    if (removable) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-secondary';
      remove.textContent = 'Retirer ce kit';
      remove.addEventListener('click', () => {
        fields.remove();
        updateFamilyConfigurationPrice();
      });
      fields.append(remove);
    }
    familyKits.append(fields);
    updateSizes();
    updateFamilyConfigurationPrice();
  }

  async function openFamilyPack() {
    if (!findProduct(familyKitIds[0]) || familyDialog.open) return;
    const params = bookingParams();
    const lines = JSON.parse(params.get('cart') || '[]');
    if (packQuantities(lines, familyPack).some(Boolean)) {
      goToCart();
      return;
    }
    familyStock = null;
    familyKits.replaceChildren();
    appendFamilyKit(false);
    appendFamilyKit(false);
    familySubmit.disabled = true;
    addKitButton.disabled = true;
    const needsDates = !['retrait', 'retour', 'slotRetrait', 'slotRetour'].every(key => params.has(key));
    familyDates.hidden = !needsDates;
    familyStatus.textContent = needsDates
      ? 'Choisissez vos dates et créneaux pour vérifier les tailles disponibles.'
      : 'Vérification du stock…';
    familyDialog.showModal();
    const request = ++familyRequest;
    if (needsDates) return;
    try {
      const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
      const { data, error } = await client.rpc('family_pack_stock', {
        p_start: params.get('retrait') + 'T' + params.get('slotRetrait'),
        p_end: params.get('retour') + 'T' + params.get('slotRetour'),
      });
      if (request !== familyRequest || !familyDialog.open) return;
      if (error || !data?.length) throw new Error('Stock indisponible');
      familyStock = new Map(data.map(row => [row.family + '|' + (row.size || ''), row.available]));
      const used = computeComponentUsage();
      for (const field of familyKits.querySelectorAll('fieldset')) {
        updateFamilySizes(field, used);
      }
      familyStatus.textContent = '';
      familySubmit.disabled = false;
      addKitButton.disabled = false;
    } catch {
      if (request !== familyRequest || !familyDialog.open) return;
      familyStatus.textContent = 'Le stock est momentanément inaccessible. Réessayez dans un instant.';
    }
  }

  function updateFamilySizes(field, usage = computeComponentUsage()) {
    if (!familyStock) return;
    for (const select of field.querySelectorAll('[data-component]')) {
      for (const option of Array.from(select.options).slice(1)) {
        const key = select.dataset.component + '|' + option.value;
        const remaining = Math.max(0, Number(familyStock.get(key) || 0) - Number(usage[key] || 0));
        option.disabled = remaining === 0;
        option.textContent = option.value + (remaining === 0 ? ' · indisponible' : ' · ' + remaining + ' dispo');
      }
    }
  }

  familyKits.addEventListener('change', event => updateFamilySizes(event.target.closest('fieldset')));
  addKitButton.addEventListener('click', () => {
    appendFamilyKit(true);
    updateFamilySizes(familyKits.lastElementChild);
    familyKits.lastElementChild.querySelector('select').focus();
  });
  document.getElementById('family-close').addEventListener('click', () => familyDialog.close());
  familyDates.addEventListener('click', () => {
    familyDialog.close();
    document.getElementById('dates').scrollIntoView();
    document.getElementById('cal-next').focus({ preventScroll: true });
  });
  document.addEventListener('click', event => {
    if (event.target.closest('[data-choose-family]')) openFamilyPack();
  });
  familyForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!familyStock) return;
    const lines = [
      { id: 'parasol', sizes: {}, qty: 1 },
      { id: 'glaciere', sizes: {}, qty: 1 },
    ];
    for (const field of familyKits.querySelectorAll('fieldset')) {
      const sizes = Object.fromEntries(Array.from(field.querySelectorAll('[data-component]'),
        select => [select.dataset.component, select.value]));
      lines.push({ id: field.querySelector('[data-kit]').value, sizes, qty: 1 });
    }
    const requested = countComponentUsage(lines, findProduct);
    const used = computeComponentUsage();
    for (const [key, qty] of Object.entries(requested)) {
      if (qty + (used[key] || 0) > (familyStock.get(key) || 0)) {
        const [family, size] = key.split('|');
        familyStatus.textContent = 'Stock insuffisant pour ' + componentLabel(family, size) + '.';
        return;
      }
    }
    for (const { id, sizes, qty } of lines) {
      const key = cartKey(id, sizes);
      cart[key] = (cart[key] || 0) + qty;
    }
    familyPack = true;
    goToCart();
  });

  function goToCart(){
    var params = bookingParams();
    if (!params.has("cart")) return;
    window.location.href = "/panier.html?" + params.toString();
  }

  document.getElementById("nav-cart-btn").addEventListener("click", goToCart);
  document.getElementById("cart-bar-btn").addEventListener("click", goToCart);

  function todayISO(){
    var now = new Date();
    var m = String(now.getMonth() + 1).padStart(2, "0");
    var d = String(now.getDate()).padStart(2, "0");
    return now.getFullYear() + "-" + m + "-" + d;
  }

  var retraitInput = document.getElementById("date-retrait");
  var retourInput = document.getElementById("date-retour");
  var todayStr = todayISO();
  var selRetrait = null;
  var selRetour = null;
  var calMonth = new Date();
  calMonth.setDate(1);

  var MOIS_FR = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];

  function isoOf(y, m, d){
    return y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  }

  function formatLabel(iso){
    if (!iso) return "à choisir";
    var parts = iso.split("-");
    var d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "long", year: "numeric" });
  }

  function renderCalendar(){
    var y = calMonth.getFullYear();
    var m = calMonth.getMonth();
    document.getElementById("cal-month-label").textContent = MOIS_FR[m] + " " + y;

    var currentMonthStr = todayStr.slice(0, 7);
    var displayedMonthStr = y + "-" + String(m + 1).padStart(2, "0");
    document.getElementById("cal-prev").disabled = displayedMonthStr <= currentMonthStr;

    var firstDay = new Date(y, m, 1).getDay();
    var offset = firstDay === 0 ? 6 : firstDay - 1;
    var daysInMonth = new Date(y, m + 1, 0).getDate();

    var html = "";
    for (var e = 0; e < offset; e++) html += '<span class="cal-day cal-empty"></span>';

    for (var d = 1; d <= daysInMonth; d++){
      var iso = isoOf(y, m, d);
      var closedInfo = (catalogue.closedDates || []).filter(function (c) { return c.date === iso; })[0];
      var disabled = iso < todayStr || !!closedInfo;
      var classes = "cal-day";
      if (iso === todayStr) classes += " cal-today";
      if (closedInfo) classes += " cal-closed";
      if (iso === selRetrait || iso === selRetour) classes += " cal-selected";
      else if (selRetrait && selRetour && iso > selRetrait && iso < selRetour) classes += " cal-in-range";
      var titleAttr = closedInfo ? ' title="Fermé : ' + closedInfo.reason + '"' : "";
      html += '<button type="button" class="' + classes + '" data-iso="' + iso + '"' + (disabled ? " disabled" : "") + titleAttr + '>' + d + '</button>';
    }
    document.getElementById("cal-grid").innerHTML = html;
  }

  var selectedSlotRetrait = "";
  var selectedSlotRetour = "";

  function renderSlotSelects(){
    var slotRetraitEl = document.getElementById("slot-retrait");
    var slotRetourEl = document.getElementById("slot-retour");

    var retraitSlots = availableSlotsFor(selRetrait, null, true);
    if (retraitSlots.indexOf(selectedSlotRetrait) === -1) selectedSlotRetrait = retraitSlots[0] || "";
    slotRetraitEl.innerHTML = retraitSlots.length
      ? retraitSlots.map(function (t) { return '<option value="' + t + '"' + (t === selectedSlotRetrait ? " selected" : "") + '>' + t + '</option>'; }).join("")
      : '<option value="">' + (selRetrait ? "Aucun créneau libre" : "Choisissez d'abord une date") + '</option>';

    var sameDay = selRetrait && selRetour && selRetrait === selRetour;
    var retourSlots = availableSlotsFor(selRetour, sameDay ? selectedSlotRetrait : null);
    if (retourSlots.indexOf(selectedSlotRetour) === -1) selectedSlotRetour = retourSlots[0] || "";
    slotRetourEl.innerHTML = retourSlots.length
      ? retourSlots.map(function (t) { return '<option value="' + t + '"' + (t === selectedSlotRetour ? " selected" : "") + '>' + t + '</option>'; }).join("")
      : '<option value="">' + (selRetour ? (sameDay ? "Aucun créneau après " + selectedSlotRetrait : "Aucun créneau libre") : "Choisissez d'abord une date") + '</option>';
  }

  function updateSelection(){
    retraitInput.value = selRetrait || "";
    retourInput.value = selRetour || "";
    document.getElementById("label-retrait").textContent = formatLabel(selRetrait);
    document.getElementById("label-retour").textContent = formatLabel(selRetour);
    renderSlotSelects();
    renderCatalogue();
    renderCartBar();
    renderCalendar();
  }

  document.getElementById("slot-retrait").addEventListener("change", function () {
    selectedSlotRetrait = this.value;
    renderSlotSelects();
    renderCatalogue();
    renderCartBar();
  });
  document.getElementById("slot-retour").addEventListener("change", function () {
    selectedSlotRetour = this.value;
    renderCatalogue();
    renderCartBar();
  });

  document.getElementById("cal-grid").addEventListener("click", function (e) {
    var btn = e.target.closest(".cal-day[data-iso]");
    if (!btn || btn.disabled) return;
    var iso = btn.getAttribute("data-iso");

    if (!selRetrait || (selRetrait && selRetour)){
      selRetrait = iso;
      selRetour = null;
    } else if (iso >= selRetrait){
      selRetour = iso;
    } else {
      selRetrait = iso;
      selRetour = null;
    }
    updateSelection();
  });

  document.getElementById("cal-prev").addEventListener("click", function () {
    calMonth.setMonth(calMonth.getMonth() - 1);
    renderCalendar();
  });
  document.getElementById("cal-next").addEventListener("click", function () {
    calMonth.setMonth(calMonth.getMonth() + 1);
    renderCalendar();
  });

  renderCalendar();
  document.getElementById("catalogue-groups").innerHTML = '<p style="color:var(--ink-soft);">Chargement des kits…</p>';
  fetch("/products.json")
    .then(function (r) { return r.json(); })
    .then(function (data) {
      catalogue = data;

      // Restaurer le panier, les dates et les créneaux transmis par la page panier.
      var pageParams = new URLSearchParams(window.location.search);
      try {
        var savedCart = JSON.parse(pageParams.get("cart") || "[]");
        savedCart.forEach(function (line) {
          if (line && line.id && findProduct(line.id) && line.qty > 0) {
            cart[cartKey(line.id, line.sizes || {})] = line.qty;
          }
        });
      } catch (e) {}
      selRetrait = pageParams.get("retrait") || null;
      selRetour = pageParams.get("retour") || null;
      selectedSlotRetrait = pageParams.get("slotRetrait") || "";
      selectedSlotRetour = pageParams.get("slotRetour") || "";
      if (selRetrait) {
        calMonth = new Date(selRetrait + "T12:00:00");
        calMonth.setDate(1);
      }

      var heroEl = document.getElementById("hero");
      // Identité graphique validée : ne pas remplacer les textes et la photo du bandeau.
      updateSelection();

      var requestedProduct = pageParams.get("produit");
      var productCard = requestedProduct && document.getElementById("produit-" + requestedProduct);
      if (productCard) {
        document.getElementById("equipment-link").href = "#" + productCard.id;
        if (window.location.hash === "#" + productCard.id) productCard.scrollIntoView();
      }
    })
    .catch(function () {
      document.getElementById("catalogue-groups").innerHTML = '<p style="color:var(--coral);">Impossible de charger les kits pour le moment.</p>';
    });
