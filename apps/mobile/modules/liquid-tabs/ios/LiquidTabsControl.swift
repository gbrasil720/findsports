import UIKit

/// As abas com a lente do sistema. O segmentado do iOS 26 usa a mesma lente da
/// barra de abas (a pílula vira vidro, estica com a velocidade e volta), mas com
/// a pílula na largura da aba. Aqui entra o que só a barra faz: a lente vai ao dedo
/// já no toque, e o ícone acende e cresce quando ela passa por cima.
final class LiquidTabsControl: UISegmentedControl {
  /// A aba escolhida, mesmo que já fosse a de agora.
  var onPick: ((Int) -> Void)?
  /// A aba aberta no app. É para ela que a lente volta quando a escolhida não abre.
  var current = 0 {
    didSet { if current != oldValue { settle() } }
  }
  /// O menu aberto por cima da barra, que esmaece embaixo dele.
  var covered = false {
    didSet { if covered != oldValue { coverLens() } }
  }

  private var icons: [(off: UIImage, on: UIImage)] = []
  private var shown: [UIImage] = []
  private var touching = false
  private var picked = (tab: -1, at: CFTimeInterval(0))
  private var link: CADisplayLink?
  /// Peças do segmentado, achadas na árvore de views; sem elas, fica o padrão dele.
  private weak var lens: UIView?
  private weak var flat: UIView?
  private var last: CGRect?
  private var movedAt: CFTimeInterval = 0
  private var inside: [CALayer] = []

  override init(frame: CGRect) {
    super.init(frame: frame)
    addTarget(self, action: #selector(changed), for: .valueChanged)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:)") }

  func show(_ next: [(off: UIImage, on: UIImage)]) {
    icons = next
    if numberOfSegments != next.count {
      removeAllSegments()
      shown = next.map(\.off)
      for (i, image) in shown.enumerated() { insertSegment(with: image, at: i, animated: false) }
      if next.indices.contains(current) { selectedSegmentIndex = current }
    }
    // Com a lente no caminho, quem acende é ela.
    if link == nil { light([selectedSegmentIndex]) }
  }

  /// A escolhida não abriu (sem conta, ou é a do menu): volta para a de agora.
  func settle() {
    guard !touching, icons.indices.contains(current), selectedSegmentIndex != current else { return }
    selectedSegmentIndex = current
    follow()
  }

  // MARK: - Toque

  /// A borda da cápsula em volta dele também é aba.
  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    bounds.insetBy(dx: -2, dy: -2).contains(point)
  }

  /// Com letra de acessibilidade, segurar o segmentado abria um balão no lugar da lente.
  override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
    type(of: gesture) != UILongPressGestureRecognizer.self
      && super.gestureRecognizerShouldBegin(gesture)
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    touching = true
    // O segmentado só solta a lente se o toque começa nela; a barra do sistema a
    // leva ao dedo de qualquer aba.
    if let finger = touches.first?.location(in: self).x {
      let tab = max(0, min(numberOfSegments - 1, Int(finger / step)))
      if tab != selectedSegmentIndex { selectedSegmentIndex = tab }
    }
    super.touchesBegan(touches, with: event)
    follow()
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    super.touchesEnded(touches, with: event)
    touching = false
    pick()
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
    super.touchesCancelled(touches, with: event)
    touching = false
    settle()
  }

  /// VoiceOver e teclado trocam sem toque. Do toque, o aviso da mesma aba chega depois
  /// do `pick`.
  @objc private func changed() {
    let echo = picked.tab == selectedSegmentIndex && CACurrentMediaTime() - picked.at < 0.3
    if !touching, !echo { pick() }
  }

  private func pick() {
    picked = (selectedSegmentIndex, CACurrentMediaTime())
    follow()
    onPick?(selectedSegmentIndex)
  }

  /// A lente ignora a opacidade de quem está em volta: a barra sumia sob o menu e ela
  /// ficava meio segundo por cima dele. À das próprias peças ela obedece. Vai nas camadas
  /// de dentro, não no `alpha` das views, que deixa de fora parte do vidro. A pílula plana
  /// (a única camada comum) o sistema anima por cima, então ela se esconde. As peças ficam
  /// guardadas porque o iOS as tira da lente pousada e usa as mesmas no toque seguinte.
  private func coverLens() {
    if covered { inside = lens?.subviews.flatMap { $0.layer.sublayers ?? [] } ?? [] }
    for part in inside {
      if type(of: part) == CALayer.self { part.isHidden = covered }
      let fade = CABasicAnimation(keyPath: "opacity")
      fade.fromValue = part.presentation()?.opacity
      fade.toValue = covered ? 0 : 1
      fade.duration = 0.12
      if covered {
        fade.fillMode = .forwards
        fade.isRemovedOnCompletion = false
      }
      part.add(fade, forKey: "cover")
    }
  }

  // MARK: - Ícone sob a lente

  private var step: CGFloat { bounds.width / CGFloat(max(1, numberOfSegments)) }

  private func center(_ tab: Int) -> CGFloat { (CGFloat(tab) + 0.5) * step }

  private func follow() {
    guard link == nil else { return }
    lens = find("LensView", in: self)
    flat = find("UISegment", in: self)?.superview
    flat?.layer.zPosition = 1
    last = nil
    link = CADisplayLink(target: self, selector: #selector(tick))
    // Sem pedir, ele roda a 60 num aparelho de 120, e o ícone acende atrás da lente.
    link?.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
    link?.add(to: .main, forMode: .common)
  }

  @objc private func tick() {
    guard let lens else { return stop() }
    let now = (lens.layer.presentation() ?? lens.layer).frame
    // O desenho de agora só chega à tela no quadro seguinte: olha um à frente.
    let next = 2 * now.midX - (last?.midX ?? now.midX)
    if touching || now != last { movedAt = CACurrentMediaTime() }
    last = now
    magnify(at: next, lens: now.size)
    if !covered { light(Set(icons.indices.filter { abs(center($0) - next) < now.width / 2 - 6 })) }
    // Ao tocar e ao soltar, o iOS apaga o ícone plano antes de a cópia da lente aparecer
    // (e depois de ela sumir). No meio da lente os dois coincidem: o plano sobe para
    // cima do apagador, e o ícone não pisca.
    let centered = icons.indices.contains { abs(center($0) - now.midX) < 10 }
    flat?.layer.zPosition = covered || centered ? 1 : 0
    // Parada de vez: solta, ela ainda espera alguns quadros para baixar.
    if CACurrentMediaTime() - movedAt > 0.3 { stop() }
  }

  /// O ícone cresce 15% dentro da lente levantada, a medida da barra do sistema. A
  /// lente estica sem mudar de área (parada 68 x 54, levantada 92 x 70), então é pela
  /// área que se sabe o quanto ela subiu. Vale para a cópia de dentro dela também, que
  /// é um espelho destes ícones.
  private func magnify(at x: CGFloat, lens size: CGSize) {
    let rest = (step - 4) * (bounds.height - 4)
    let lift = min(1, max(0, size.width * size.height / rest - 1) / 0.75)
    for segment in flat?.subviews ?? [] {
      // De 0 a 1 enquanto a borda da lente atravessa o ícone, de 30.
      let cover = min(1, max(0, (size.width / 2 + 15 - abs(segment.center.x - x)) / 30))
      let scale = 1 + 0.15 * lift * cover
      segment.layer.sublayerTransform = CATransform3DMakeScale(scale, scale, 1)
    }
  }

  private func stop() {
    light([selectedSegmentIndex])
    guard !touching else { return }
    flat?.subviews.forEach { $0.layer.sublayerTransform = CATransform3DIdentity }
    link?.invalidate()
    link = nil
  }

  private func light(_ tabs: Set<Int>) {
    for i in icons.indices {
      let image = tabs.contains(i) ? icons[i].on : icons[i].off
      guard shown[i] !== image else { continue }
      shown[i] = image
      setImage(image, forSegmentAt: i)
    }
  }

  private func find(_ name: String, in view: UIView) -> UIView? {
    for child in view.subviews {
      if NSStringFromClass(type(of: child)).hasSuffix(name) { return child }
      if let found = find(name, in: child) { return found }
    }
    return nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    // O trilho cinza do segmentado: o fundo daqui é a cápsula de vidro.
    for view in subviews where type(of: view) == UIImageView.self { view.isHidden = true }
  }
}
