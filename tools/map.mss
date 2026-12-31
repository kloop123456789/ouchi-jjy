// JJY 送信所マップ。CartoCSS から SVG のレイヤーごとにスタイルを生成する。
@sea: #edf4f7;
@land: #91adbe;
@accent: #ff955c;
Map { background-color: @sea; }

#graticule {
  line-color: #89acbf;
  line-width: 0.65;
  line-opacity: 0.27;
}
#prefecture { polygon-fill: @land; }
#selected { polygon-fill: @accent; }
#boundaries {
  line-color: #ffffff;
  line-opacity: 0.88;
  line-join: round;
  line-width: 0.85;
}
#coast {
  line-color: darken(@land, 15%);
  line-opacity: 0.8;
  line-width: 0.5;
  line-join: round;
}
