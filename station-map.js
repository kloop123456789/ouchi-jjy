'use strict';

// Coordinates are [longitude, latitude] as published by NICT.
// https://www.nict.go.jp/sts/jjy.html
(() => {
  const sites = [
    { khz: 40, name: '福島局', mountain: 'おおたかどや山', area: '福島県田村市・川内村', ids: [7],
      point: [140.848889, 37.372500], label: [308, 219] },
    { khz: 60, name: '九州局', mountain: 'はがね山', area: '佐賀県佐賀市・福岡県糸島市', ids: [40, 41],
      point: [130.175556, 33.465556], label: [20, 85] }
  ];
  const svg = d3.select('#japan');
  const topology = globalThis.japanTopology;
  const shapes = topology.objects.japan;
  const projection = d3.geoConicConformal()
    .parallels([31, 45]).rotate([-137.5, 0]).center([0, 38])
    .scale(1060).translate([235, 158]);
  const path = d3.geoPath(projection).digits(2);
  const features = topojson.feature(topology, shapes).features;
  const land = svg.append('g').attr('aria-hidden', 'true');
  const grid = d3.geoGraticule().extent([[117, 26], [158, 51]]).step([3, 3]);
  land.append('path').attr('class', 'graticule').attr('d', path(grid()));

  const prefectures = land.selectAll('.prefecture').data(features).join('path')
    .attr('class', 'prefecture').attr('data-prefecture', d => d.properties.nam_ja)
    .attr('d', path);
  land.append('path').attr('class', 'boundaries')
    .attr('d', path(topojson.mesh(topology, shapes, (a, b) => a !== b)));
  land.append('path').attr('class', 'coast')
    .attr('d', path(topojson.mesh(topology, shapes, (a, b) => a === b)));

  // 沖縄県は左下の別枠に収め、本図は両送信所を見分けやすい縮尺にする。
  const okinawa = features.find(d => d.properties.id === 47);
  const inset = d3.geoMercator().fitExtent([[9, 272], [87, 307]], okinawa);
  land.append('path').attr('class', 'inset-line').attr('d', 'M0,251 H69 L95,277 V316');
  land.append('text').attr('class', 'inset-title').attr('x', 12).attr('y', 269).text('沖縄');
  prefectures.filter(d => d === okinawa).classed('coast', true).attr('d', d3.geoPath(inset));

  const stations = svg.selectAll('.map-station').data(sites).join('g')
    .attr('class', 'map-station').attr('role', 'button')
    .attr('data-khz', d => d.khz)
    .attr('aria-label', d => d.name + ' ' + d.khz + ' kHz、' + d.mountain + '（' + d.area + '）')
    .on('click', (_, d) => choose(d))
    .on('keydown', (event, d) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      choose(d);
    });

  function choose(site) {
    const input = document.querySelector('input[name=station][value="' + site.khz + '"]');
    // A disabled fieldset also prevents changing stations from the map.
    if (!input.matches(':disabled')) input.click();
  }

  stations.each(function (site) {
    const g = d3.select(this);
    const [x, y] = projection(site.point);
    const [lx, ly] = site.label;
    g.append('title').text(site.mountain + '送信所（' + site.area + '）');
    const anchor = site.khz === 40 ? lx + 38 : lx + 85;
    const bendY = y + anchor - x;
    g.append('path').attr('class', 'leader').attr('d',
      'M' + x + ',' + y + ' L' + anchor + ',' + bendY + ' V' + (ly + 33));
    const pin = g.append('g').attr('transform', 'translate(' + x + ',' + y + ')');
    pin.append('circle').attr('class', 'pin-hit').attr('r', 25);
    for (const r of [34, 22, 13]) pin.append('circle').attr('class', 'ring').attr('r', r);
    pin.append('circle').attr('class', 'pin').attr('r', 7);

    const label = g.append('g').attr('class', 'map-label').attr('transform', 'translate(' + lx + ',' + ly + ')');
    label.append('rect').attr('width', 152).attr('height', 65).attr('rx', 10);
    label.append('text').attr('class', 'site-name').attr('x', 14).attr('y', 26).text(site.name);
    label.append('text').attr('class', 'site-khz').attr('x', 138).attr('y', 26)
      .attr('text-anchor', 'end').text(site.khz + ' kHz');
    label.append('text').attr('class', 'mountain').attr('x', 14).attr('y', 49).text(site.mountain);
  });

  globalThis.updateStationMap = (khz, disabled) => {
    const site = sites.find(d => d.khz === khz);
    const place = document.getElementById('place');
    if (place.textContent !== site.area) place.textContent = site.area;
    stations.attr('aria-pressed', d => d === site)
      .attr('aria-disabled', disabled).attr('tabindex', disabled ? -1 : 0);
    prefectures.classed('selected', d => site.ids.includes(d.properties.id));
  };
})();
