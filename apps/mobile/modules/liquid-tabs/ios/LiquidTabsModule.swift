import ExpoModulesCore
import UIKit

struct TabIcon: Record {
  @Field var uri = ""
  @Field var scale = 1.0
}

struct Tab: Record {
  @Field var label = ""
  @Field var off = TabIcon()
  @Field var on = TabIcon()
}

public class LiquidTabsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LiquidTabs")

    View(LiquidTabsView.self) {
      Events("onPick")
      Prop("tabs") { (view: LiquidTabsView, tabs: [Tab]) in view.tabs = tabs }
      Prop("selected") { (view: LiquidTabsView, tab: Int) in view.control.current = tab }
      Prop("covered") { (view: LiquidTabsView, covered: Bool) in view.control.covered = covered }
      Prop("pill") { (view: LiquidTabsView, color: UIColor) in view.control.selectedSegmentTintColor = color }
      Prop("vertical") { (view: LiquidTabsView, vertical: Bool) in view.vertical = vertical }
      OnViewDidUpdateProps { (view: LiquidTabsView) in view.reload() }
      AsyncFunction("settle") { (view: LiquidTabsView) in view.control.settle() }
    }
  }
}

final class LiquidTabsView: ExpoView {
  let control = LiquidTabsControl(frame: .zero)
  var tabs: [Tab] = []
  /// Em pé (iPhone Duo): o segmentado só existe deitado, então ele gira e os ícones
  /// giram de volta.
  var vertical = false { didSet { if vertical != oldValue { images = [:] } } }
  private let onPick = EventDispatcher()
  private var images: [String: UIImage] = [:]

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addSubview(control)
    control.onPick = { [weak self] tab in self?.onPick(["index": tab]) }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    control.transform = vertical ? CGAffineTransform(rotationAngle: .pi / 2) : .identity
    // O segmentado deixa 2 em volta da pílula, que assim fica a 4 da borda.
    let box = bounds.insetBy(dx: 2, dy: 2).size
    control.bounds.size = vertical ? CGSize(width: box.height, height: box.width) : box
    control.center = CGPoint(x: bounds.midX, y: bounds.midY)
  }

  func reload() {
    let icons = tabs.compactMap { tab -> (off: UIImage, on: UIImage)? in
      guard let off = image(tab.off, tab.label), let on = image(tab.on, tab.label) else { return nil }
      return (off, on)
    }
    if icons.count == tabs.count { control.show(icons) }
  }

  /// No app os PNG estão no pacote e saem na hora; no Metro vêm pela rede.
  private func image(_ icon: TabIcon, _ label: String) -> UIImage? {
    if let ready = images[icon.uri] { return ready }
    guard let url = URL(string: icon.uri) else { return nil }
    let turn = vertical
    let decode = { (data: Data?) -> UIImage? in
      guard let data, var image = UIImage(data: data, scale: icon.scale) else { return nil }
      if turn, let cg = image.cgImage { image = UIImage(cgImage: cg, scale: icon.scale, orientation: .left) }
      image = image.withRenderingMode(.alwaysOriginal)
      image.accessibilityLabel = label
      return image
    }
    if url.isFileURL {
      images[icon.uri] = decode(try? Data(contentsOf: url))
      return images[icon.uri]
    }
    URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
      DispatchQueue.main.async {
        guard let self, self.vertical == turn, self.images[icon.uri] == nil, let image = decode(data) else { return }
        self.images[icon.uri] = image
        self.reload()
      }
    }.resume()
    return nil
  }
}
